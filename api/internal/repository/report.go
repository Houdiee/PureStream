package repository

import (
	"context"
	"database/sql"
	"math"

	"github.com/Houdiee/PureStream/api/internal/listing"
	"github.com/Houdiee/PureStream/api/internal/report"
	"github.com/Houdiee/PureStream/api/internal/segments"
)

type ReportRepository struct {
	db *sql.DB
}

func NewReportRepository(db *sql.DB) *ReportRepository {
	return &ReportRepository{db}
}

// The rows filed under the viewer's kind, title, season and episode ($1 to $4); a movie's season and episode are
// NULL, which IS NOT DISTINCT FROM counts as equal.
const candidatesWhere = `kind = $1 AND title = $2
	AND season IS NOT DISTINCT FROM $3::integer AND episode IS NOT DISTINCT FROM $4::integer`

// A report by what it says, to the hundredth: rows that still say it are kept as they are.
type vote struct {
	severity   segments.Severity
	start, end int64
	upvote     bool
}

func voteOf(severity segments.Severity, start, end float64, upvote bool) vote {
	return vote{severity, int64(math.Round(start * 100)), int64(math.Round(end * 100)), upvote}
}

// Whether a reporter's row is in the set a save of `viewing` replaces: the rows that apply to it (listing.Applies, as
// for reading), and on the same site every row for that episode, whatever episode title it was filed under. A site
// shows one title per episode, so another means it was renamed or misread; counted apart, each title would be a
// fresh set of reports the limits never see.
func inSaveSet(filed, viewing listing.Listing) bool {
	return listing.Applies(filed, viewing) || filed.Platform == viewing.Platform
}

// Makes the reporter's set for what they're watching (inSaveSet) the already-normalized `own`. Unchanged rows that
// apply are kept, so they keep the site, episode title and extension version they were made with; the rest of the set
// is deleted and new rows inserted.
func (repo *ReportRepository) ReplaceOwnReports(ctx context.Context, reporterHash, extensionVersion, network string, viewing listing.Listing, own report.OwnReports) error {
	tx, err := repo.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// One save per reporter at a time, or two at once could both insert.
	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, reporterHash); err != nil {
		return err
	}

	wanted := map[vote]int{}
	for _, r := range own.Upvotes {
		wanted[voteOf(r.Severity, r.Start, r.End, true)]++
	}
	for _, r := range own.Downvotes {
		wanted[voteOf(r.Severity, r.Start, r.End, false)]++
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT id, platform, kind, title, season, episode, episode_title, severity, start_time, end_time, upvote
		FROM reports
		WHERE reporter_hash = $5 AND `+candidatesWhere,
		viewing.Kind, viewing.Title, viewing.Season, viewing.Episode, reporterHash,
	)
	if err != nil {
		return err
	}
	var stale []int64
	for rows.Next() {
		var id int64
		var r segments.Report
		if err := rows.Scan(&id, &r.Platform, &r.Kind, &r.Title, &r.Season, &r.Episode, &r.EpisodeTitle, &r.Severity, &r.Start, &r.End, &r.Upvote); err != nil {
			rows.Close()
			return err
		}
		if !inSaveSet(r.Listing, viewing) {
			continue
		}
		if v := voteOf(r.Severity, r.Start, r.End, r.Upvote); wanted[v] > 0 && listing.Applies(r.Listing, viewing) {
			wanted[v]--
			continue
		}
		stale = append(stale, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if err := withinNewReporters(ctx, tx, reporterHash, network, wanted); err != nil {
		return err
	}
	if err := withinDailyListings(ctx, tx, reporterHash, viewing, wanted); err != nil {
		return err
	}
	if len(stale) > 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM reports WHERE id = ANY($1)`, stale); err != nil {
			return err
		}
	}

	insert := func(r report.Range, upvote bool) error {
		v := voteOf(r.Severity, r.Start, r.End, upvote)
		if wanted[v] == 0 {
			return nil
		}
		wanted[v]--
		_, err := tx.ExecContext(ctx, `
			INSERT INTO reports (kind, reporter_hash, severity, start_time, end_time, upvote, platform, title, season, episode, episode_title, extension_version)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
			viewing.Kind, reporterHash, r.Severity, r.Start, r.End, upvote, viewing.Platform, viewing.Title, viewing.Season, viewing.Episode, viewing.EpisodeTitle, extensionVersion,
		)
		return err
	}
	for _, r := range own.Upvotes {
		if err := insert(r, true); err != nil {
			return err
		}
	}
	for _, r := range own.Downvotes {
		if err := insert(r, false); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Deletes every report the reporter made, on every listing: "Delete my data" in the extension. Under the same lock as
// a save, so one in flight can't put rows back after it.
func (repo *ReportRepository) DeleteReporter(ctx context.Context, reporterHash string) error {
	tx, err := repo.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, reporterHash); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM reports WHERE reporter_hash = $1`, reporterHash); err != nil {
		return err
	}
	return tx.Commit()
}

// Whether a save adds any report (rather than only keeping or removing).
func adding(wanted map[vote]int) bool {
	for _, n := range wanted {
		if n > 0 {
			return true
		}
	}
	return false
}

// A reporter's first save that adds a report counts against its network's new reporters for today (handler.FromOrigin
// hashed the network); past report.MaxNewReportersPerNetwork it's refused. Counted in the save's transaction, so a
// refused one isn't counted, and older days' rows go as today's are written.
func withinNewReporters(ctx context.Context, tx *sql.Tx, reporterHash, network string, wanted map[vote]int) error {
	if !adding(wanted) {
		return nil
	}
	var known bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM reports WHERE reporter_hash = $1)`, reporterHash).Scan(&known); err != nil {
		return err
	}
	if known {
		return nil
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM new_reporters WHERE day < current_date`); err != nil {
		return err
	}
	var count int
	err := tx.QueryRowContext(ctx, `
		INSERT INTO new_reporters (day, network) VALUES (current_date, $1)
		ON CONFLICT (day, network) DO UPDATE SET count = new_reporters.count + 1
		RETURNING count`, network).Scan(&count)
	if err != nil {
		return err
	}
	if count > report.MaxNewReportersPerNetwork {
		return report.ErrTooManyNewReporters
	}
	return nil
}

// A save that adds reports (`wanted` left over once the kept rows are counted) to a set the reporter hasn't added
// to in the last day is refused once they've added to report.MaxListingsPerDay others. Run in the save's
// transaction, under its per-reporter lock, so two saves can't both slip past it.
func withinDailyListings(ctx context.Context, tx *sql.Tx, reporterHash string, viewing listing.Listing, wanted map[vote]int) error {
	if !adding(wanted) {
		return nil
	}
	// Each set the reporter added to in the last day, by the same test as the save's: an episode counts once per site.
	rows, err := tx.QueryContext(ctx, `
		SELECT DISTINCT platform, kind, title, season, episode, episode_title FROM reports
		WHERE reporter_hash = $1 AND created_at > now() - interval '1 day'`,
		reporterHash,
	)
	if err != nil {
		return err
	}
	defer rows.Close()
	type set struct {
		platform, title string
		kind            listing.Kind
		season, episode int
	}
	others := map[set]bool{}
	for rows.Next() {
		var filed listing.Listing
		if err := rows.Scan(&filed.Platform, &filed.Kind, &filed.Title, &filed.Season, &filed.Episode, &filed.EpisodeTitle); err != nil {
			return err
		}
		sameEpisode := filed.Kind == viewing.Kind && filed.Title == viewing.Title &&
			equalNumber(filed.Season, viewing.Season) && equalNumber(filed.Episode, viewing.Episode)
		if sameEpisode && inSaveSet(filed, viewing) {
			continue
		}
		others[set{filed.Platform, filed.Title, filed.Kind, numberOf(filed.Season), numberOf(filed.Episode)}] = true
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(others) >= report.MaxListingsPerDay {
		return report.ErrTooManyListings
	}
	return nil
}

func equalNumber(a, b *int) bool { return (a == nil) == (b == nil) && (a == nil || *a == *b) }

// A season or episode number for a map key: 0 for a movie's, which has none.
func numberOf(n *int) int {
	if n == nil {
		return 0
	}
	return *n
}

// The reports of the same kind filed under the same title, season and episode: candidates,
// since the platform and episode-title checks are left to segments.ForListing.
func (repo *ReportRepository) ReportsForListing(ctx context.Context, viewing listing.Listing) ([]segments.Report, error) {
	rows, err := repo.db.QueryContext(ctx, `
		SELECT reporter_hash, severity, start_time, end_time, upvote, platform, kind, title, season, episode, episode_title
		FROM reports
		WHERE `+candidatesWhere,
		viewing.Kind, viewing.Title, viewing.Season, viewing.Episode,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	reports := []segments.Report{}
	for rows.Next() {
		var r segments.Report
		if err := rows.Scan(&r.ReporterHash, &r.Severity, &r.Start, &r.End, &r.Upvote, &r.Platform, &r.Kind, &r.Title, &r.Season, &r.Episode, &r.EpisodeTitle); err != nil {
			return nil, err
		}
		reports = append(reports, r)
	}
	return reports, rows.Err()
}
