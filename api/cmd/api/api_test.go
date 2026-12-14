package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Houdiee/PureStream/api/internal/handler"
	"github.com/Houdiee/PureStream/api/internal/report"
	"github.com/Houdiee/PureStream/api/internal/repository"
	"github.com/Houdiee/PureStream/api/internal/service"
)

// The API end to end, on a database of its own. PURESTREAM_TEST_DATABASE_URL names a Postgres server
// the test may create databases on (the dev one works); without it, the test is skipped.
const testDatabaseEnv = "PURESTREAM_TEST_DATABASE_URL"

const (
	reporterA = "aaaaaaaa-0000-4000-8000-000000000001"
	reporterB = "bbbbbbbb-0000-4000-8000-000000000002"
	reporterC = "cccccccc-0000-4000-8000-000000000003"
	reporterD = "dddddddd-0000-4000-8000-000000000004"
	viewer    = "eeeeeeee-0000-4000-8000-000000000005"
)

// The server named by testDatabaseEnv, which must be on this machine: a production address set by mistake fails
// here instead of the test making databases there. Skipped without it.
func localServer(t *testing.T) string {
	t.Helper()
	serverURL := os.Getenv(testDatabaseEnv)
	if serverURL == "" {
		t.Skip(testDatabaseEnv + " is not set")
	}
	u, err := url.Parse(serverURL)
	if err != nil {
		t.Fatalf("%s isn't a URL: %v", testDatabaseEnv, err)
	}
	if host := u.Hostname(); host != "localhost" && host != "127.0.0.1" && host != "::1" {
		t.Fatalf("%s must name a Postgres on this machine, not %q", testDatabaseEnv, host)
	}
	return serverURL
}

// A throwaway database on the server, migrated to the latest schema, dropped when the test ends.
func scratchDatabase(t *testing.T, serverURL string) *sql.DB {
	t.Helper()
	db := emptyDatabase(t, serverURL)
	if err := repository.Migrate(context.Background(), db); err != nil {
		t.Fatal(err)
	}
	return db
}

// A throwaway database with nothing in it, dropped when the test ends.
func emptyDatabase(t *testing.T, serverURL string) *sql.DB {
	t.Helper()
	admin, err := sql.Open("pgx", serverURL)
	if err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("purestream_test_%d", time.Now().UnixNano())
	if _, err := admin.Exec("CREATE DATABASE " + name); err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(serverURL)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	db, err := sql.Open("pgx", u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		db.Close()
		if _, err := admin.Exec("DROP DATABASE " + name + " WITH (FORCE)"); err != nil {
			t.Errorf("dropping %s: %v", name, err)
		}
		admin.Close()
	})
	return db
}

// Requests to the test server. A request that can't be sent answers status 0 with the error, which the
// subtest's own check reports (a Fatal here would stop the wrong test, or run outside one).
type api struct {
	base string
}

// As in production, every request comes through Cloudflare: the origin secret, and the visitor's address.
const originSecret = "test origin secret"

// The extension version every request sends unless a test says otherwise.
const extensionVersion = "1.0.0"

// A request from `reporter` (none if ""), sent by extensionVersion.
func (a api) do(method, reporter, path, body string) (int, string) {
	headers := map[string]string{"X-PureStream-Version": extensionVersion}
	if reporter != "" {
		headers["X-Reporter-Id"] = reporter
	}
	return a.send(method, path, body, headers)
}

func (a api) send(method, path, body string, headers map[string]string) (int, string) {
	req, err := http.NewRequest(method, a.base+path, strings.NewReader(body))
	if err != nil {
		return 0, err.Error()
	}
	// Each reporter from an address of its own unless a test names one, so the limit on new reporters per network
	// only counts where a test means it to.
	req.Header.Set(handler.OriginHeader, originSecret)
	req.Header.Set("CF-Connecting-IP", fmt.Sprintf("10.0.%d.%d", crc32.ChecksumIEEE([]byte(headers["X-Reporter-Id"]))%250, len(headers["X-Reporter-Id"])))
	for name, value := range headers {
		req.Header.Set(name, value)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, err.Error()
	}
	defer res.Body.Close()
	text, _ := io.ReadAll(res.Body)
	return res.StatusCode, strings.TrimSpace(string(text))
}

func (a api) put(reporter, kind, query, body string) int {
	status, _ := a.do(http.MethodPut, reporter, "/listings/"+kind+"/reports?"+query, body)
	return status
}

func (a api) get(reporter, kind, query string) string {
	_, body := a.do(http.MethodGet, reporter, "/listings/"+kind+"/segments?"+query, "")
	return body
}

func (a api) getStatus(reporter, kind, query string) int {
	status, _ := a.do(http.MethodGet, reporter, "/listings/"+kind+"/segments?"+query, "")
	return status
}

func show(platform, title string, season, episode int, episodeTitle string) string {
	v := url.Values{"platform": {platform}, "title": {title}, "season": {strconv.Itoa(season)}, "episode": {strconv.Itoa(episode)}}
	if episodeTitle != "" {
		v.Set("episode_title", episodeTitle)
	}
	return v.Encode()
}

func movie(platform, title string) string {
	return url.Values{"platform": {platform}, "title": {title}}.Encode()
}

func rng(start, end float64, severity int) string {
	return fmt.Sprintf(`{"start":%v,"end":%v,"severity":%d}`, start, end, severity)
}

func votes(upvotes, downvotes []string) string {
	return fmt.Sprintf(`{"upvotes":[%s],"downvotes":[%s]}`, strings.Join(upvotes, ","), strings.Join(downvotes, ","))
}

func up(ranges ...string) string { return votes(ranges, nil) }

// A GET response: community segments, then the requester's own upvotes and downvotes.
func response(segments []string, own ...[]string) string {
	upvotes, downvotes := []string{}, []string{}
	if len(own) > 0 {
		upvotes = own[0]
	}
	if len(own) > 1 {
		downvotes = own[1]
	}
	return fmt.Sprintf(`{"segments":[%s],"own":%s}`, strings.Join(segments, ","), votes(upvotes, downvotes))
}

func list(ranges ...string) []string { return ranges }

// JSON as one string, keys sorted, so two encodings of the same value compare equal.
func canonical(t *testing.T, raw []byte) string {
	t.Helper()
	var value any
	if err := json.Unmarshal(raw, &value); err != nil {
		t.Fatalf("%v: %s", err, raw)
	}
	out, _ := json.Marshal(value)
	return string(out)
}

func check[T comparable](t *testing.T, name string, want, got T) {
	t.Helper()
	if got != want {
		t.Errorf("%s:\n  want %v\n  got  %v", name, want, got)
	}
}

func TestAPI(t *testing.T) {
	serverURL := localServer(t)
	db := scratchDatabase(t, serverURL)
	reports := routes(handler.NewReportHandler(service.NewReportService(repository.NewReportRepository(db))), db)
	server := httptest.NewServer(handler.FromOrigin(originSecret, []byte("network key"), reports))
	defer server.Close()
	a := api{server.URL}
	r100 := rng(100, 140, 2)

	// A reporter's rows under a normalized title, in time order: "platform episode_title" each.
	stored := func(reporter, title string) string {
		t.Helper()
		rows, err := db.Query(`SELECT platform, episode_title FROM reports WHERE reporter_hash = $1 AND title = $2 ORDER BY start_time, severity`, report.HashReporterID(reporter), title)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var platform, episodeTitle string
			if err := rows.Scan(&platform, &episodeTitle); err != nil {
				t.Fatal(err)
			}
			out = append(out, strings.TrimSpace(platform+" "+episodeTitle))
		}
		return strings.Join(out, ", ")
	}

	t.Run("same site, no episode titles", func(t *testing.T) {
		office := show("netflix", "The Office", 2, 3, "")
		check(t, "A saves", 204, a.put(reporterA, "show", office, up(r100)))
		check(t, "B gets it", response(list(r100)), a.get(reporterB, "show", office))
		check(t, "A gets it as their own, not as community", response(nil, list(r100)), a.get(reporterA, "show", office))
		check(t, "title normalized", response(list(r100)), a.get(reporterB, "show", show("netflix", "THE  office!", 2, 3, "")))
		check(t, "another episode", response(nil), a.get(reporterB, "show", show("netflix", "The Office", 2, 4, "")))
		check(t, "same title as a movie", response(nil), a.get(reporterB, "movie", movie("netflix", "The Office")))
		check(t, "another site, no titles", response(nil), a.get(reporterB, "show", show("primevideo", "The Office", 2, 3, "")))
		check(t, "another site, only the viewer titled", response(nil), a.get(reporterB, "show", show("primevideo", "The Office", 2, 3, "Office Olympics")))
	})

	t.Run("pooling across sites", func(t *testing.T) {
		pooled := rng(101.2, 142.4, 2)
		check(t, "A on Netflix", 204, a.put(reporterA, "show", show("netflix", "The Mentalist", 1, 1, "Pilot"), up(r100)))
		check(t, "B on Prime Video", 204, a.put(reporterB, "show", show("primevideo", "The Mentalist", 1, 1, "PILOT"), up(rng(104, 144, 2))))
		check(t, "C on Netflix, untitled", 204, a.put(reporterC, "show", show("netflix", "The Mentalist", 1, 1, ""), up(rng(300, 320, 1))))
		check(t, "HBO Max, titled: A and B pooled", response(list(pooled)), a.get(viewer, "show", show("hbomax", "The Mentalist", 1, 1, "Pilot")))
		check(t, "HBO Max, untitled: nothing", response(nil), a.get(viewer, "show", show("hbomax", "The Mentalist", 1, 1, "")))
		check(t, "Netflix, titled: A, B and C", response(list(pooled, rng(300, 320, 1))), a.get(viewer, "show", show("netflix", "The Mentalist", 1, 1, "Pilot")))
		check(t, "Netflix, untitled: A and C", response(list(r100, rng(300, 320, 1))), a.get(viewer, "show", show("netflix", "The Mentalist", 1, 1, "")))
		check(t, "Prime, untitled: B", response(list(rng(104, 144, 2))), a.get(viewer, "show", show("primevideo", "The Mentalist", 1, 1, "")))
		check(t, "Netflix, another title: C", response(list(rng(300, 320, 1))), a.get(viewer, "show", show("netflix", "The Mentalist", 1, 1, "Red John")))
		check(t, "A's Netflix report is its own on Prime", response(list(rng(104, 144, 2)), list(r100)), a.get(reporterA, "show", show("primevideo", "The Mentalist", 1, 1, "Pilot")))
		check(t, "but not on Prime untitled", response(list(rng(104, 144, 2))), a.get(reporterA, "show", show("primevideo", "The Mentalist", 1, 1, "")))
	})

	t.Run("saving keeps unchanged reports as they were made", func(t *testing.T) {
		onPrime := show("primevideo", "Monk", 1, 1, "Pilot")
		check(t, "A saves on Netflix", 204, a.put(reporterA, "show", show("netflix", "Monk", 1, 1, "Pilot"), up(r100)))
		// The extension saves the viewer's whole set: here A's Netflix report plus a new one on Prime.
		check(t, "A saves from Prime", 204, a.put(reporterA, "show", onPrime, up(r100, rng(200, 230, 1))))
		check(t, "the Netflix report keeps its site", "netflix pilot, primevideo pilot", stored(reporterA, "monk"))
		check(t, "A saves again from Netflix, untitled", 204, a.put(reporterA, "show", show("netflix", "Monk", 1, 1, ""), up(r100)))
		check(t, "unchanged keeps its title; the Prime one doesn't apply there", "netflix pilot, primevideo pilot", stored(reporterA, "monk"))
		check(t, "A drops the Prime one from Prime", 204, a.put(reporterA, "show", onPrime, up(r100)))
		check(t, "only the Netflix one is left", "netflix pilot", stored(reporterA, "monk"))
	})

	t.Run("on one site, a reporter has one set per episode, whatever its episode title", func(t *testing.T) {
		const renamer = "99999999-0000-4000-8000-000000000010"
		episode := func(platform, episodeTitle string) string { return show(platform, "Renamed", 1, 1, episodeTitle) }
		check(t, "saved under one title", 204, a.put(renamer, "show", episode("netflix", "Old Name"), up(r100)))
		check(t, "saved under another", 204, a.put(renamer, "show", episode("netflix", "New Name"), up(r100, rng(200, 230, 1))))
		check(t, "the set moved to the new title", "netflix new name, netflix new name", stored(renamer, "renamed"))
		for n := 1; n <= 3; n++ {
			check(t, "a fresh title each time", 204, a.put(renamer, "show", episode("netflix", fmt.Sprintf("Title %d", n)), up(r100)))
		}
		check(t, "still one set, never piling up", "netflix title 3", stored(renamer, "renamed"))
		check(t, "another site keeps its own", 204, a.put(renamer, "show", episode("primevideo", "Elsewhere"), up(rng(200, 230, 1))))
		check(t, "both sites' sets", "netflix title 3, primevideo elsewhere", stored(renamer, "renamed"))
	})

	// Whose reports go is the ID's, from its header: the server holds only hashes, so only that ID's holder can.
	t.Run("deleting a reporter's data removes only their reports, on every listing", func(t *testing.T) {
		const leaving = "dddddddd-0000-4000-8000-000000000021"
		staying := show("netflix", "Leaving", 1, 1, "")
		check(t, "a show", 204, a.put(leaving, "show", staying, up(r100)))
		check(t, "a movie", 204, a.put(leaving, "movie", movie("primevideo", "Leaving"), up(r100)))
		check(t, "someone else, on the same show", 204, a.put(reporterB, "show", staying, up(r100)))
		status, _ := a.do(http.MethodDelete, "eeeeeeee-0000-4000-8000-000000000022", "/reports", "")
		check(t, "a stranger deletes their own, none", 204, status)
		check(t, "which leaves theirs alone", "netflix, primevideo", stored(leaving, "leaving"))
		status, _ = a.do(http.MethodDelete, leaving, "/reports", "")
		check(t, "deleted", 204, status)
		check(t, "none of theirs is left", "", stored(leaving, "leaving"))
		check(t, "the other reporter's stays", "netflix", stored(reporterB, "leaving"))
		status, _ = a.do(http.MethodDelete, "", "/reports", "")
		check(t, "without an ID", 400, status)
	})

	t.Run("a day's titles count an episode once per site", func(t *testing.T) {
		const spree = "99999999-0000-4000-8000-000000000011"
		check(t, "an episode on Netflix", 204, a.put(spree, "show", show("netflix", "Twice", 1, 1, ""), up(r100)))
		check(t, "the same episode on Prime Video", 204, a.put(spree, "show", show("primevideo", "Twice", 1, 1, ""), up(r100)))
		for n := 3; n <= report.MaxListingsPerDay; n++ {
			if status := a.put(spree, "movie", movie("netflix", fmt.Sprintf("Twice %d", n)), up(r100)); status != 204 {
				t.Fatalf("title %d: status %d", n, status)
			}
		}
		check(t, "one more is refused", 429, a.put(spree, "movie", movie("netflix", "Twice 51"), up(r100)))
	})

	t.Run("a network brings in a few new reporters a day, never refusing ones it knows", func(t *testing.T) {
		save := func(reporter, network string, body string) int {
			status, _ := a.send(http.MethodPut, "/listings/movie/reports?"+movie("netflix", "One network"), body, map[string]string{
				"X-PureStream-Version": extensionVersion,
				"X-Reporter-Id":        reporter,
				"CF-Connecting-IP":     network,
			})
			return status
		}
		id := func(n int) string { return fmt.Sprintf("12345678-0000-4000-8000-%012d", n) }
		for n := 1; n <= report.MaxNewReportersPerNetwork; n++ {
			check(t, fmt.Sprintf("new reporter %d", n), 204, save(id(n), "198.51.100.20", up(r100)))
		}
		check(t, "one more from that network", 429, save(id(99), "198.51.100.20", up(r100)))
		check(t, "nothing of it saved", "", stored(id(99), "one network"))
		check(t, "a reporter it already brought in", 204, save(id(1), "198.51.100.20", up(rng(200, 230, 1))))
		check(t, "a new one saving nothing", 204, save(id(98), "198.51.100.20", up()))
		check(t, "a new one from another network", 204, save(id(97), "198.51.100.21", up(r100)))
		// One IPv6 home is one network, however many addresses it uses.
		for n := 1; n <= report.MaxNewReportersPerNetwork; n++ {
			check(t, fmt.Sprintf("IPv6 reporter %d", n), 204, save(id(200+n), fmt.Sprintf("2001:db8:1:2::%d", n), up(r100)))
		}
		check(t, "one more from that IPv6 home", 429, save(id(299), "2001:db8:1:2::99", up(r100)))
	})

	t.Run("a day's titles are capped, never removing or changing one", func(t *testing.T) {
		const spree = "99999999-0000-4000-8000-000000000009"
		title := func(n int) string { return movie("netflix", fmt.Sprintf("Spree %d", n)) }
		// An episode, then movies up to the cap.
		episode := show("netflix", "Spree", 1, 1, "")
		check(t, "an episode", 204, a.put(spree, "show", episode, up(r100)))
		for n := 2; n <= report.MaxListingsPerDay; n++ {
			if status := a.put(spree, "movie", title(n), up(r100)); status != 204 {
				t.Fatalf("title %d: status %d", n, status)
			}
		}
		check(t, "one more title is refused", 429, a.put(spree, "movie", title(report.MaxListingsPerDay+1), up(r100)))
		check(t, "nothing of it saved", "", stored(spree, "spree "+strconv.Itoa(report.MaxListingsPerDay+1)))
		check(t, "a movie from today can still change", 204, a.put(spree, "movie", title(2), up(rng(200, 230, 1))))
		check(t, "so can the episode", 204, a.put(spree, "show", episode, up(rng(200, 230, 1))))
		check(t, "reports can still be removed", 204, a.put(spree, "movie", title(3), up()))
		check(t, "an empty save of a new title is fine", 204, a.put(spree, "movie", title(report.MaxListingsPerDay+2), up()))
	})

	t.Run("saving replaces and normalizes", func(t *testing.T) {
		q := show("netflix", "Saving", 1, 1, "")
		check(t, "save", 204, a.put(reporterA, "show", q, up(r100)))
		check(t, "replace", 204, a.put(reporterA, "show", q, up(rng(200, 230, 1))))
		check(t, "only the new report", response(nil, list(rng(200, 230, 1))), a.get(reporterA, "show", q))
		// Normalized on the way in (report.Normalize has the cases): 15 minutes is stored as 10.
		check(t, "15 minutes", 204, a.put(reporterA, "show", q, up(rng(0, 900, 3))))
		check(t, "cut to 10", response(nil, list(rng(0, 600, 3))), a.get(reporterA, "show", q))
		check(t, "empty save", 204, a.put(reporterA, "show", q, up()))
		check(t, "clears", response(nil), a.get(reporterA, "show", q))
	})

	t.Run("one save at a time per reporter", func(t *testing.T) {
		q := show("netflix", "Concurrent", 1, 1, "")
		var wg sync.WaitGroup
		statuses := make([]int, 8)
		for i := range statuses {
			wg.Add(1)
			go func() {
				defer wg.Done()
				statuses[i] = a.put(reporterD, "show", q, up(r100))
			}()
		}
		wg.Wait()
		for i, status := range statuses {
			check(t, fmt.Sprintf("save %d", i+1), 204, status)
		}
		check(t, "one row, not one per save", "netflix", stored(reporterD, "concurrent"))
	})

	// The requests the extension makes and the replies it reads, shared with its test
	// (extension/tests/api/listings.test.ts), so the two halves agree.
	t.Run("the extension's requests", func(t *testing.T) {
		raw, err := os.ReadFile("testdata/contract.json")
		if err != nil {
			t.Fatal(err)
		}
		var contract struct {
			// What the extension sends on every request, with example values.
			Headers map[string]string
			// "Delete my data".
			DeleteAll struct{ Path string }
			Examples  map[string]struct {
				Put struct {
					Path string
					Body json.RawMessage
				}
				Get struct {
					Path  string
					Reply json.RawMessage
				}
			}
		}
		if err := json.Unmarshal(raw, &contract); err != nil {
			t.Fatal(err)
		}
		for name, e := range contract.Examples {
			status, _ := a.send(http.MethodPut, e.Put.Path, string(e.Put.Body), contract.Headers)
			check(t, name+": saved", 204, status)
			status, reply := a.send(http.MethodGet, e.Get.Path, "", contract.Headers)
			check(t, name+": read", 200, status)
			check(t, name+": the reply", canonical(t, e.Get.Reply), canonical(t, []byte(reply)))
		}
		status, _ := a.send(http.MethodDelete, contract.DeleteAll.Path, "", contract.Headers)
		check(t, "every report deleted", 204, status)
		for name, e := range contract.Examples {
			_, reply := a.send(http.MethodGet, e.Get.Path, "", contract.Headers)
			check(t, name+": none left", response(nil), reply)
		}
	})

	t.Run("the extension version is stored, and kept by unchanged reports", func(t *testing.T) {
		q := movie("netflix", "Versions")
		as := func(version, body string) int {
			status, _ := a.send(http.MethodPut, "/listings/movie/reports?"+q, body,
				map[string]string{"X-Reporter-Id": reporterB, "X-PureStream-Version": version})
			return status
		}
		versions := func() string {
			t.Helper()
			rows, err := db.Query(`SELECT extension_version FROM reports WHERE reporter_hash = $1 AND title = 'versions' ORDER BY start_time`, report.HashReporterID(reporterB))
			if err != nil {
				t.Fatal(err)
			}
			defer rows.Close()
			var out []string
			for rows.Next() {
				var v string
				if err := rows.Scan(&v); err != nil {
					t.Fatal(err)
				}
				out = append(out, v)
			}
			return strings.Join(out, ", ")
		}
		check(t, "saved by 1.0.0", 204, as("1.0.0", up(r100)))
		check(t, "1.1.0 adds a report, keeping the first", 204, as("1.1.0", up(r100, rng(200, 230, 1))))
		check(t, "each row has the version that made it", "1.0.0, 1.1.0", versions())
	})

	t.Run("migrations", func(t *testing.T) {
		// The migrations recorded: one row each, so a second start that applied any again would add rows.
		latest := func(db *sql.DB) (applied int) {
			t.Helper()
			if err := db.QueryRow(`SELECT count(*) FROM goose_db_version`).Scan(&applied); err != nil {
				t.Fatal(err)
			}
			return applied
		}
		before := latest(db)
		if err := repository.Migrate(context.Background(), db); err != nil {
			t.Fatal(err)
		}
		check(t, "a second start applies nothing", before, latest(db))

		// A database made before migrations, by the table's own CREATE TABLE, with a report in it.
		old := emptyDatabase(t, serverURL)
		first, err := os.ReadFile("../../internal/repository/migrations/00001_reports.sql")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := old.Exec(string(first)); err != nil {
			t.Fatal(err)
		}
		if _, err := old.Exec(`INSERT INTO reports (kind, reporter_hash, severity, start_time, end_time, upvote, platform, title, episode_title)
			VALUES ('movie', 'h', 1, 1, 2, true, 'netflix', 'old', '')`); err != nil {
			t.Fatal(err)
		}
		if err := repository.Migrate(context.Background(), old); err != nil {
			t.Fatal(err)
		}
		check(t, "adopted, then brought up to date", before, latest(old))
		var version sql.NullString
		if err := old.QueryRow(`SELECT extension_version FROM reports WHERE title = 'old'`).Scan(&version); err != nil {
			t.Fatal(err)
		}
		check(t, "its report kept, with no version", false, version.Valid)
	})

	t.Run("validation", func(t *testing.T) {
		valid := show("netflix", "X", 1, 1, "")
		status, _ := a.do(http.MethodGet, "", "/listings/show/segments?"+valid, "")
		check(t, "no reporter ID", 400, status)
		check(t, "uppercase reporter ID", 400, a.getStatus(strings.ToUpper(reporterA), "show", valid))
		withVersion := func(version string) int {
			headers := map[string]string{"X-Reporter-Id": reporterA}
			if version != "" {
				headers["X-PureStream-Version"] = version
			}
			status, _ := a.send(http.MethodGet, "/listings/show/segments?"+valid, "", headers)
			return status
		}
		check(t, "no extension version", 400, withVersion(""))
		check(t, "a leading zero", 400, withVersion("1.02.0"))
		check(t, "five parts", 400, withVersion("1.0.0.0.1"))
		check(t, "not a version", 400, withVersion("v1"))
		check(t, "a two-part version", 200, withVersion("1.2"))
		check(t, "unknown kind", 400, a.getStatus(reporterA, "tv", valid))
		check(t, "unknown platform", 400, a.getStatus(reporterA, "show", show("example", "X", 1, 1, "")))
		check(t, "no platform", 400, a.getStatus(reporterA, "show", "title=X&season=1&episode=1"))
		check(t, "no title", 400, a.getStatus(reporterA, "show", "platform=netflix&season=1&episode=1"))
		check(t, "punctuation-only title", 400, a.getStatus(reporterA, "movie", movie("netflix", " - ")))
		check(t, "show without season and episode", 400, a.getStatus(reporterA, "show", movie("netflix", "X")))
		check(t, "season past the database's integers", 400, a.getStatus(reporterA, "show", show("netflix", "X", 2147483648, 1, "")))
		check(t, "season 0", 400, a.getStatus(reporterA, "show", show("netflix", "X", 0, 1, "")))
		check(t, "movie with a season", 400, a.getStatus(reporterA, "movie", show("netflix", "X", 1, 1, "")))
		check(t, "movie with an episode title", 400, a.getStatus(reporterA, "movie", movie("netflix", "X")+"&episode_title=Pilot"))
		check(t, "severity 4", 400, a.put(reporterA, "show", valid, up(rng(1, 2, 4))))
		check(t, "end before start", 400, a.put(reporterA, "show", valid, up(rng(5, 2, 1))))
		check(t, "negative start", 400, a.put(reporterA, "show", valid, up(rng(-1, 2, 1))))
		check(t, "bad JSON", 400, a.put(reporterA, "show", valid, "{nope"))
		check(t, "a body past 32 KiB", 413, a.put(reporterA, "show", valid, up(strings.Repeat(rng(1, 2, 1)+",", 1500)+rng(1, 2, 1))))
	})

	t.Run("health, with the database up", func(t *testing.T) {
		status, _ := a.do(http.MethodGet, "", "/health", "")
		check(t, "health", 200, status)
	})
}
