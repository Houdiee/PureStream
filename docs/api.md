# API

The Go backend: it stores everyone's reports, runs the report algorithm and serves finished segments. Read the root
[`AGENTS.md`](../AGENTS.md) first, and the algorithm's specification, [`docs/report-algorithm.md`](report-algorithm.md),
before changing anything about reports.

Paths are relative to `api/` unless they start at the root.

## Overview

Go 1.26, `net/http` (method + path-pattern `ServeMux`), `database/sql` with `pgx/v5/stdlib`, `godotenv`, `log/slog`
(JSON to stdout, with source), goose for migrations. Setup and the checks are in `AGENTS.md`, _Setup and checks_; the
end-to-end test and the tuning harness in `docs/testing.md`, _Commands_.

- **It's public:** anyone may call it within its rate limits, and the scenes it serves are open data (CC BY 4.0, the
  README's _License_).
- **It holds only reports and the hashed reporter IDs on them,** plus each network's count of new reporters for the
  day. A viewer's own reports are just their rows for what they're watching. It calls no outside services.
- **Its environment:** `.env.local` is optional (`godotenv` loads it for local dev; production uses the environment):
  `DATABASE_URL` (required), `PORT` (default 8080, where the extension's `API_URL` points) and, in production,
  `ORIGIN_SECRET` (_New reporters per network_). Without the secret the server refuses to start unless
  `PURESTREAM_DEV=1` says it's development, so a production deploy missing it fails instead of taking requests that
  skip Cloudflare.

## Layout

```
cmd/api/main.go              wiring, routes(), server timeouts
cmd/api/api_test.go          the routes end to end on a throwaway database (needs PURESTREAM_TEST_DATABASE_URL),
                             including the extension's own requests (testdata/contract.json, shared with its tests)
                             and the migrations
internal/handler/            HTTP: parse the reporter, extension version and listing, status codes (report.go, parse.go); FromOrigin, the origin check and the visitor's network (client.go)
internal/service/report.go   GetSegments (community segments + the requester's own), ReplaceOwnReports (normalize, store)
internal/repository/         SQL: Migrate (migrations/, migrations.sum, migrate_test.go), ReplaceOwnReports, ReportsForListing
internal/listing/            Listing, New (normalizes and validates), NormalizeTitle, NormalizeEpisodeTitle, validPlatforms, Applies
internal/report/             a reporter's own reports: Range, OwnReports (Validate, Normalize), OwnReportsOf, reporter ID hashing
internal/segments/           the algorithm, pure: Severity, Report, ForListing, grouping, quantiles, CommunitySegments; constants.go; the tuning harness (simulation_test.go)
```

Layering: handler → service → repository. The pure parts (`listing`, `report`, `segments`) have no I/O and are
unit-tested.

## Requests

Every route but `/health` requires two headers:

- **`X-Reporter-Id`:** an anonymous lowercase UUID the extension makes once. It works like a password, so only its
  sha256 (`report.HashReporterID`) is stored, in `reporter_hash`, and it's never returned. Missing or malformed: 400.
- **`X-PureStream-Version`:** the manifest's version (`report.ValidExtensionVersion`: 1 to 4 dot-separated numbers;
  otherwise 400). It's stored on each report a save inserts, as `extension_version`, so a release that read a site wrong
  can have its reports found and corrected; it also tells the versions still installed apart, for a change they'd
  answer differently.

### `GET /listings/{kind}/segments?platform=&title=&season=&episode=&episode_title=`

- **The path and query are the listing** (`listing.New`): `kind` `movie` or `show`; `platform` one of
  `validPlatforms`; `title` as the site shows it; for a show `season` and `episode` (whole numbers from 1 that fit the
  database's integers) and an optional `episode_title`; for a movie none of the three. Anything else is a 400.
- **Titles are normalized:** composed (NFC), lowercase letters with their marks and numbers of any script, one space
  between words. Generic episode titles become none. Which reports apply is `listing.Applies`: the spec's _Which
  reports apply_.
- **Response** (`service.SegmentsResponse`):
  `{ "segments": [{ start, end, severity }], "own": { "upvotes": [...], "downvotes": [...] } }`. `segments` come from
  everyone else's reports, computed per request; `own` is the requester's that apply. Other people's raw reports never
  leave.
- **`Cache-Control: no-store`:** the reply holds the requester's own reports, so a cache must never serve it to anyone
  else.

### `PUT /listings/{kind}/reports` (same query)

Body `{ "upvotes": [{ "start": 15, "end": 30, "severity": 1 }], "downvotes": [...] }`. Response 204.

- **Validation** (`OwnReports.Validate`, a 400 with a short readable message the extension shows in a toast): at most 50
  reports once merged, severity 1–3, `start ≥ 0`, `end > start` to the hundredth, an end within 24 hours, valid JSON.
- **One vote per scene** (`OwnReports.Normalize`), whatever the order: same-severity upvotes that overlap or touch
  merge, and so do downvotes; every range is cut to `MaxReportSeconds` (10 min) and kept to the hundredth; then a
  downvote under the reporter's own same-severity upvote, as cut, is dropped. It cuts rather than rejects: the
  extension applies a change before saving it, so a rejected save would fail every later one. Different people's
  reports never merge.
- **The reporter's set for the listing becomes the saved set,** in one transaction (`inSaveSet`): their rows that apply
  to it, and on the same site every row for that episode, whatever episode title it was filed under. Counted apart,
  each episode title would be a fresh set the limits never see. A row that applies and still says the same thing
  (severity, start, end, up or down) is kept as it was made, with its own platform and episode title; the rest are
  deleted and new ones inserted with this listing. So saving from another site never relabels a report.
- **Saves for one reporter run one at a time** (an advisory lock on the hash), so two tabs can't both insert.

### `DELETE /reports`

Deletes every report the requester made, on every listing ("Delete my data" in the extension), under the same
per-reporter lock as a save, and answers 204. Whose reports go comes only from the `X-Reporter-Id` header, hashed:
there's no way to name another reporter, so only the holder of an ID can delete its reports.

### `GET /health`

200 while the database answers a ping within 2 s, and 503 otherwise: the host's health check.

### Limits

- **Bounds:** a body of at most 32 KiB (a larger one is a 413), 10 s read and write timeouts, and 5 s for a request's
  database work (`databaseTimeout`), so a stuck database or a queue on one reporter's lock can't hold every pooled
  connection.
- **New reporters per network** (`MaxNewReportersPerNetwork`, 5; `handler.FromOrigin`, `withinNewReporters`): a
  reporter ID costs nothing to make, so a script could otherwise use a fresh one for every save.
  - A reporter's first save that adds reports counts against its network for the day, and past 5 it's refused with a
    429 ("Too many new reporters from your network today. Try again tomorrow"). A reporter already known is never
    refused.
  - The network is the visitor's IPv4 address, or its IPv6 /48 (the most one site is usually given), kept only as an
    HMAC under the origin secret, in `new_reporters` with that day's count; older days' rows go as new ones are written.
  - In production Cloudflare passes the visitor's address in `CF-Connecting-IP`, and a Cloudflare rule adds
    `X-Origin-Secret` to every request: the API refuses (403) any request without it but `/health`, which the host
    calls directly, since anyone reaching the server another way could set the visitor header to anything. In
    development (no secret) it's the connection's own address.
  - Viewers behind one address share the limit: a mobile carrier, a VPN or a campus puts many on one IPv4 address, so
    once 5 new IDs came from it in a day, the next new viewer's first save is refused until the next day. Revisit with
    real traffic.
- **A day's listings** (`MaxListingsPerDay`, 50; `withinDailyListings` in the repository): a save that adds reports to a
  listing the reporter hasn't added to in the last 24 hours is refused with a 429 ("You've reported on 50 episodes or
  movies today. Try again tomorrow") once they've added to 50 others, counted from `created_at`, an episode once per
  site (the same test as the save's set). That's past anyone's
  viewing, so one ID can't fill the database with made-up titles. Removing reports, or changing a listing reported on
  that day, is never refused. It runs in the save's transaction, under its per-reporter lock.
- **Request rates** are limited at the HTTPS proxy: behind it every request shares its address.

### Stopping

On SIGINT or SIGTERM the server takes no new requests, finishes those in flight (up to 10 s) and then closes the
database; a second signal stops it at once. A deploy drops no save only if the host waits that long before killing the
old server (on Railway, `RAILWAY_DEPLOYMENT_DRAINING_SECONDS`); a save that fails anyway stays pending in the extension
and goes out with the next change.

## Data

```sql
reports (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,                -- never reused
         kind TEXT NOT NULL CHECK (kind IN ('movie', 'show')),
         reporter_hash TEXT NOT NULL,                               -- sha256 of the reporter ID
         severity INTEGER NOT NULL CHECK (severity BETWEEN 1 AND 3),
         start_time NUMERIC(9,2) NOT NULL, end_time NUMERIC(9,2) NOT NULL,   -- `end` is reserved
         upvote BOOLEAN NOT NULL,                                   -- false: a downvote
         platform TEXT NOT NULL,                                    -- where it was made
         title TEXT NOT NULL,                                       -- normalized
         season INTEGER, episode INTEGER,                           -- NULL for a movie
         episode_title TEXT NOT NULL,                               -- '' when unknown or generic
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),             -- when the vote was first saved
         extension_version TEXT)                                    -- the version that saved it; NULL before it was kept
INDEX (kind, title, season, episode), INDEX (reporter_hash)

new_reporters (day DATE, network TEXT,                                 -- an HMAC of the network, never an address
               count INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (day, network))  -- new IDs it brought in that day; only today's kept
```

- **Every lookup filters on `kind`** (from the URL path), so a show misread as a movie while a selector was broken never
  reaches the show once it reads correctly again. SQL selects the candidates (kind, title, season, episode, null-safe);
  `listing.Applies` decides platform and episode titles.
- **Reporters exist only as the hash on their rows.** Nothing derived is stored; segments are computed on every
  request.
- **`created_at`** counts the listings a reporter added to in a day (_A day's listings_). An unchanged row keeps it, and
  its `extension_version`, on every save.
- **The schema changes only through migrations.**

## Migrations

The schema is a series of SQL files, `internal/repository/migrations/`, embedded in the binary. At startup, before
serving, `repository.Migrate` has goose (MIT) apply each one not yet applied: in number order, each in its own
transaction, recorded in `goose_db_version`, under a Postgres advisory lock (so servers starting at once wait for each
other). A failure stops the server and leaves the database as it was before that migration.

- **Adding one:** `NNNNN_what_it_does.sql`, the next number, starting with `-- +goose Up`. Migrations only go forward,
  and undoing one is another migration. `go test ./internal/repository/` then fails and prints the file's line for
  `migrations/migrations.sum`; add it. The end-to-end test runs every migration on a fresh database.
- **A shipped migration never changes.** Production has already run it, so an edit would reach only new databases, which
  would then quietly differ. `TestMigrationsUnchanged` checks every file against `migrations.sum`, and that they're
  numbered from 00001 with no gaps. A migration not yet on `main` (never deployed) may still be edited, with its
  line updated.
- **`-- +goose NO TRANSACTION`** on its own line runs a file outside a transaction, for what can't run in one
  (`CREATE INDEX CONCURRENTLY`).
- **When deploys overlap** (the new server starts, passes `/health`, then the old one stops), the old code runs for a
  moment against the new schema. A change it depends on then takes three releases: expand (add the new, copy the data,
  write both), switch (use only the new), contract (drop the old). Adding a column takes one.
- **A field the extension sees** (a JSON field, a query parameter) follows the contract's rule instead (_The contract
  with the extension_).

**Example: renaming `created_at` to `first_saved_at`.** `00004_rename_created_at.sql`:

```sql
-- +goose Up
ALTER TABLE reports RENAME COLUMN created_at TO first_saved_at;
```

It's instant at any size: only the name changes. Then update the query that names it (`withinDailyListings`), its line
in `migrations.sum` and this doc. Earlier migrations keep the old name, indexes follow the column, and the extension
never sees column names. That's one release when the host stops the old server before starting the new one, and three
when deploys overlap.

## Backups

The reports are the project's lasting value. Railway keeps them (Pro plan, the Postgres service's Backups tab):

- **Point-in-time recovery:** the database can be rewound to any minute in about the last four weeks. A restore creates
  a new Postgres service beside the old one; point the API's `DATABASE_URL` at it.
- **Scheduled backups** of the database's volume, daily, restored in place.

## The contract with the extension

The extension and the API share no code. **Change both sides in the same piece of work.**

- **Checked on both sides:** example requests and replies (`cmd/api/testdata/contract.json`), "Delete my data"'s
  request, and the headers every request carries. The extension sends exactly those requests (`extension/tests/api/listings.test.ts`) and the API
  answers them with those replies (`cmd/api/api_test.go`). The rule for generic episode titles, written in both, is
  checked on both sides on the examples in `episode-titles.json` beside it.
- **The contract only grows.** Installed extensions update on their browsers' schedule, so the API keeps
  answering every version still out there: a field or parameter is added, never renamed, removed or given a new
  meaning. A request whose shape changes keeps its old example in `contract.json` beside the new one, and both are
  tested. The version header tells versions apart, for a change that must answer them differently.
- **Share links are a contract too:** a `v: 1` link stays readable forever.
- **No CORS headers:** the extension's requests are allowed by its host permissions, and a web page's are refused by
  the browser, so no site can send them from its visitors' browsers. The one fetch a content script makes itself is
  Netflix's own metadata, from netflix.com.

| Concern          | Extension                                                                                                                                                                   | API                                                                                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Base URL         | `API_URL` (`src/url.ts`): `http://localhost:8080/` in dev builds, `https://api.purestream.dev/` in release builds (`src/urls.ts`, also the manifest's host permission)      | `PORT` (default 8080)                                                                                                                                                    |
| Fetch            | `GET listings/{movie\|show}/segments?platform=&title=[&season=&episode=&episode_title=]` → `{ segments, own }`: `listingParams` and `GET_SEGMENTS` in `src/api/listings.ts` | `handler.GetSegments`: community segments from everyone else's reports, plus the requester's own (`own`); raw reports never leave                                        |
| Save             | `PUT listings/{kind}/reports`, same query, body `{ upvotes, downvotes }`: `PUT_REPORTS`, sent by the scene store                                                            | `handler.PutReports`: `OwnReports.Validate` and `Normalize`; the reporter's set for that listing becomes the saved set (unchanged rows kept as made)                     |
| Listing          | `Listing`, `ViewingContext` in `src/model.ts`; each adapter's `getListing`                                                                                                  | `parseListing`, `listing.New` (normalizes titles, blanks generic episode titles, validates), `listing.Applies`                                                           |
| Kind             | `"movie" \| "show"`                                                                                                                                                         | `listing.KindMovie` / `KindShow`, the `{kind}` path segment                                                                                                              |
| Own reports JSON | `OwnReports`, `Range` in `src/model.ts`                                                                                                                                     | `report.OwnReports`, `report.Range`                                                                                                                                      |
| Reporter         | `X-Reporter-Id` on every request: an anonymous UUID (`src/api/reporter-id.ts`, `sync:reporterId`)                                                                           | required (400 otherwise), a lowercase UUID, **stored only as a sha256 hash**, never returned; a new ID's first save counts against its network's 5 a day (429 past them) |
| Version          | `X-PureStream-Version` on every request: the manifest's version (`src/api/client.ts`)                                                                                       | required (400 otherwise), 1 to 4 dot-separated numbers (`report.ValidExtensionVersion`); stored on each report a save inserts (`extension_version`)                      |
| Severity         | `Severity = 1 \| 2 \| 3`, `SEVERITY_LABELS` in `src/model.ts`                                                                                                               | `segments.Severity` (`SeveritySuggestive/Revealing/Explicit`), the DB `CHECK`, the loop in `CommunitySegments`                                                           |
| Platforms        | `PlatformName` in `src/model.ts` (each adapter's `name`)                                                                                                                    | `validPlatforms` in `internal/listing/listing.go` (else "Invalid platform")                                                                                              |
| Length cap       | `MAX_REPORT_SECONDS` (600) in `src/model.ts`; the scene store cuts own reports to it                                                                                        | `segments.MaxReportSeconds`; `Normalize` cuts every saved range                                                                                                          |
| Report cap       | `MAX_OWN_REPORTS` (50) in `src/model.ts`: the scene store refuses a shared report past it, with a message                                                                   | `report.MaxOwnReports`, counted after merging (`Validate`)                                                                                                               |
| Times            | seconds to the hundredth (`hundredths`, `roundRange` before PUT); shown as whole seconds rounded down, like a player                                                        | `numeric(9,2)`, `float64`; `Normalize` keeps hundredths                                                                                                                  |
| Errors           | a non-2xx's body, when it's short plain text, is shown in a toast; anything else only its status (`FetchError::BadResponse`)                                                | `http.Error(w, "<short readable message>", status)`                                                                                                                      |

## Conventions

- **Method receivers** are short names for their type (`h *ReportHandler`, `repo *ReportRepository`, `o OwnReports`), as
  Go has it. Constructors are `NewXxx(deps...) *Xxx`.
- **Validation errors are capitalised sentences,** against Go's lowercase habit: they go to the viewer as they are, in
  the extension's error toast.
- **Errors:** `http.Error(w, msg, status)`. A 500 always sends "Internal server error" and logs the real error with
  `slog` fields (`kind`, `title`), through `writeServiceError`.
- **Validation lives on the types** (`OwnReports.Validate`; a `Listing` exists only through `listing.New`), not in
  handlers.
- **`gofmt`** formats everything.
