package segments

import (
	"math"
	"sort"

	"github.com/Houdiee/PureStream/api/internal/listing"
)

// Severity is the flat 1-3 scale (SEVERITY_LABELS in the extension's model.ts).
type Severity int

const (
	SeveritySuggestive Severity = 1
	SeverityRevealing  Severity = 2
	SeverityExplicit   Severity = 3
)

func (s Severity) Valid() bool { return s >= SeveritySuggestive && s <= SeverityExplicit }

// Report is one stored report: an upvote (this happens here) or a downvote (it doesn't).
type Report struct {
	ReporterHash    string
	Severity        Severity
	Start, End      float64 // seconds to the hundredth, half-open [Start, End)
	Upvote          bool
	listing.Listing // where it was filed
}

// Segment is a time range to filter at a severity.
type Segment struct {
	Start    float64  `json:"start"`
	End      float64  `json:"end"`
	Severity Severity `json:"severity"`
}

// Times are kept to the hundredth of a second.
func Hundredths(t float64) float64 { return math.Round(t*100) / 100 }

// Touching ranges (a.End == b.Start) don't overlap.
func Overlaps(aStart, aEnd, bStart, bEnd float64) bool {
	return aStart < bEnd && aEnd > bStart
}

// ForListing returns the reports that apply to what's being watched (listing.Applies).
func ForListing(reports []Report, viewing listing.Listing) []Report {
	out := []Report{}
	for _, r := range reports {
		if listing.Applies(r.Listing, viewing) {
			out = append(out, r)
		}
	}
	return out
}

// Groups same-severity upvotes sorted by start into scenes: a report joins the current scene when it
// overlaps or touches it (starts at or before the scene's furthest end so far).
func groupScenes(sorted []Report) [][]Report {
	if len(sorted) == 0 {
		return nil
	}
	var scenes [][]Report
	current := []Report{sorted[0]}
	sceneEnd := sorted[0].End
	for _, r := range sorted[1:] {
		if r.Start <= sceneEnd {
			sceneEnd = max(sceneEnd, r.End)
			current = append(current, r)
			continue
		}
		scenes = append(scenes, current)
		current = []Report{r}
		sceneEnd = r.End
	}
	return append(scenes, current)
}

// Quantiles with linear interpolation between neighbours: q = 0.5 is the median (the average of the
// middle two for an even count).
func quantile(values []float64, q float64) float64 {
	sorted := append([]float64(nil), values...)
	sort.Float64s(sorted)
	pos := q * float64(len(sorted)-1)
	lower := int(math.Floor(pos))
	if lower+1 >= len(sorted) {
		return sorted[lower]
	}
	return sorted[lower] + (pos-float64(lower))*(sorted[lower+1]-sorted[lower])
}

// The scene's start and end: the StartQuantile of its reports' starts and EndQuantile of their ends.
func sceneShape(scene []Report) (float64, float64) {
	starts, ends := make([]float64, len(scene)), make([]float64, len(scene))
	for i, r := range scene {
		starts[i], ends[i] = r.Start, r.End
	}
	return Hundredths(quantile(starts, StartQuantile)), Hundredths(quantile(ends, EndQuantile))
}

func countPeople(reports []Report) int {
	seen := map[string]bool{}
	for _, r := range reports {
		seen[r.ReporterHash] = true
	}
	return len(seen)
}

// CommunitySegments computes the segments from the reports for one listing, leaving out the
// requester's own. A scene is filtered when at least Floor(people) people upvoted it and at least
// UpvotersPerDownvoter upvoters stand behind each person with a downvote against it: a downvote is against the one
// same-severity scene it overlaps most, since the extension only ever sends one scene's bounds.
func CommunitySegments(reports []Report, requester string) []Segment {
	upvotesBySeverity := map[Severity][]Report{}
	var counted, downvotes []Report
	for _, r := range reports {
		if requester != "" && r.ReporterHash == requester {
			continue
		}
		counted = append(counted, r)
		if r.Upvote {
			upvotesBySeverity[r.Severity] = append(upvotesBySeverity[r.Severity], r)
		} else {
			downvotes = append(downvotes, r)
		}
	}
	floor := Floor(countPeople(counted))

	type scene struct {
		start, end float64
		support    int
		against    map[string]bool
	}
	scenes := map[Severity][]*scene{}
	for severity := SeveritySuggestive; severity <= SeverityExplicit; severity++ {
		upvotes := upvotesBySeverity[severity]
		sort.SliceStable(upvotes, func(a, b int) bool {
			if upvotes[a].Start != upvotes[b].Start {
				return upvotes[a].Start < upvotes[b].Start
			}
			return upvotes[a].End > upvotes[b].End
		})
		for _, group := range groupScenes(upvotes) {
			start, end := sceneShape(group)
			scenes[severity] = append(scenes[severity], &scene{start: start, end: end, support: countPeople(group), against: map[string]bool{}})
		}
	}

	for _, d := range downvotes {
		var best *scene
		most := 0.0
		for _, s := range scenes[d.Severity] {
			if overlap := min(d.End, s.end) - max(d.Start, s.start); overlap > most {
				best, most = s, overlap
			}
		}
		if best != nil {
			best.against[d.ReporterHash] = true
		}
	}

	out := []Segment{}
	for severity := SeveritySuggestive; severity <= SeverityExplicit; severity++ {
		for _, s := range scenes[severity] {
			if s.end <= s.start || s.support < floor || float64(s.support) < UpvotersPerDownvoter*float64(len(s.against)) {
				continue
			}
			out = append(out, Segment{Start: s.start, End: s.end, Severity: severity})
		}
	}

	sort.SliceStable(out, func(a, b int) bool { return out[a].Start < out[b].Start })
	return out
}
