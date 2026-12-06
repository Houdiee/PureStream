package report

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"sort"

	"github.com/Houdiee/PureStream/api/internal/segments"
)

// A time range at a severity: one report.
type Range struct {
	Start    float64           `json:"start"`
	End      float64           `json:"end"`
	Severity segments.Severity `json:"severity"`
}

// The requester's own reports for one listing, saved and returned as a whole.
type OwnReports struct {
	Upvotes   []Range `json:"upvotes"`
	Downvotes []Range `json:"downvotes"`
}

// One reporter's reports for a listing: a viewer has a handful (a long film, a few dozen at most).
const MaxOwnReports = 50

// The listings one reporter may add reports to in a day, past anyone's viewing: one ID can't fill the database with
// made-up titles (new IDs are free, so the proxy's rate limit bounds the rest). Removing reports, or changing a
// listing already reported on that day, is never refused.
const MaxListingsPerDay = 50

// New reporter IDs one network may bring in a day: an ID costs nothing to make, so one machine could otherwise
// flood the database with a fresh ID per save. Synced browsers share one ID, so a household needs a few at most.
const MaxNewReportersPerNetwork = 5

var ErrTooManyNewReporters = errors.New("Too many new reporters from your network today. Try again tomorrow")

var ErrTooManyListings = fmt.Errorf("You've reported on %d episodes or movies today. Try again tomorrow", MaxListingsPerDay)

// No video runs a day: a time past it is a mistake or made up.
const MaxTimeSeconds = 24 * 60 * 60

func (r Range) Validate() error {
	if !r.Severity.Valid() {
		return errors.New("Invalid severity")
	}
	if r.Start < 0 {
		return errors.New("Start time must not be negative")
	}
	// Compared as stored, to the hundredth: a shorter range would be saved with no length.
	if segments.Hundredths(r.End) <= segments.Hundredths(r.Start) {
		return errors.New("End time must be after start time")
	}
	if r.End > MaxTimeSeconds {
		return errors.New("Times must be within 24 hours")
	}
	return nil
}

func (o OwnReports) Validate() error {
	// Counted as saved, after merging: pieces of one scene are one report.
	if len(merge(o.Upvotes))+len(merge(o.Downvotes)) > MaxOwnReports {
		return fmt.Errorf("At most %d reports can be saved at once", MaxOwnReports)
	}
	for _, r := range append(append([]Range{}, o.Upvotes...), o.Downvotes...) {
		if err := r.Validate(); err != nil {
			return err
		}
	}
	return nil
}

// One vote per scene within one person's reports, whatever order they came in: same-severity reports
// of one kind that overlap or touch merge into one, each cut to MaxReportSeconds (so neither one long
// report nor a chain of touching pieces can blank more than that) and kept to the hundredth. A downvote
// is dropped where the person's own same-severity upvote, as cut, overlaps it.
func (o OwnReports) Normalize() OwnReports {
	upvotes := capped(merge(o.Upvotes))
	downvotes := []Range{}
	for _, d := range merge(o.Downvotes) {
		if !overlapsSameSeverity(d, upvotes) {
			downvotes = append(downvotes, d)
		}
	}
	return OwnReports{Upvotes: upvotes, Downvotes: capped(downvotes)}
}

func capped(ranges []Range) []Range {
	for i := range ranges {
		ranges[i].Start = segments.Hundredths(ranges[i].Start)
		ranges[i].End = segments.Hundredths(min(ranges[i].End, ranges[i].Start+segments.MaxReportSeconds))
	}
	return ranges
}

func merge(ranges []Range) []Range {
	sorted := append([]Range{}, ranges...)
	sort.Slice(sorted, func(a, b int) bool {
		if sorted[a].Severity != sorted[b].Severity {
			return sorted[a].Severity < sorted[b].Severity
		}
		return sorted[a].Start < sorted[b].Start
	})
	out := []Range{}
	for _, r := range sorted {
		if last := len(out) - 1; last >= 0 && out[last].Severity == r.Severity && r.Start <= out[last].End {
			out[last].End = max(out[last].End, r.End)
			continue
		}
		out = append(out, r)
	}
	return out
}

func overlapsSameSeverity(r Range, others []Range) bool {
	for _, o := range others {
		if o.Severity == r.Severity && segments.Overlaps(r.Start, r.End, o.Start, o.End) {
			return true
		}
	}
	return false
}

// The reporter's own reports among reports that apply.
func OwnReportsOf(applicable []segments.Report, reporterHash string) OwnReports {
	own := OwnReports{Upvotes: []Range{}, Downvotes: []Range{}}
	for _, r := range applicable {
		if r.ReporterHash != reporterHash {
			continue
		}
		entry := Range{Start: r.Start, End: r.End, Severity: r.Severity}
		if r.Upvote {
			own.Upvotes = append(own.Upvotes, entry)
		} else {
			own.Downvotes = append(own.Downvotes, entry)
		}
	}
	return own
}

// Reporter IDs are anonymous, client-generated UUIDs (crypto.randomUUID). They act as a secret, so
// only their hash is stored.
var reporterIDPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func ValidReporterID(id string) bool {
	return reporterIDPattern.MatchString(id)
}

// The version of the extension that saves a report, as a browser extension's manifest writes it: 1 to 4
// dot-separated numbers without leading zeros ("1.0.3").
var extensionVersionPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){0,3}$`)

func ValidExtensionVersion(version string) bool {
	return extensionVersionPattern.MatchString(version)
}

func HashReporterID(id string) string {
	sum := sha256.Sum256([]byte(id))
	return hex.EncodeToString(sum[:])
}
