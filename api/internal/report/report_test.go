package report

import (
	"reflect"
	"strings"
	"testing"

	"github.com/Houdiee/PureStream/api/internal/listing"
	"github.com/Houdiee/PureStream/api/internal/segments"
)

func r(start, end float64, severity segments.Severity) Range {
	return Range{Start: start, End: end, Severity: severity}
}

func TestNormalize(t *testing.T) {
	cases := []struct {
		name     string
		in, want OwnReports
	}{
		{"overlapping and touching pieces merge",
			OwnReports{Upvotes: []Range{r(130, 140, 2), r(100, 120, 2), r(110, 130, 2)}},
			OwnReports{Upvotes: []Range{r(100, 140, 2)}, Downvotes: []Range{}}},
		{"a gap keeps pieces apart",
			OwnReports{Upvotes: []Range{r(100, 120, 2), r(121, 140, 2)}},
			OwnReports{Upvotes: []Range{r(100, 120, 2), r(121, 140, 2)}, Downvotes: []Range{}}},
		{"severities stay apart",
			OwnReports{Upvotes: []Range{r(100, 120, 2), r(110, 130, 3)}},
			OwnReports{Upvotes: []Range{r(100, 120, 2), r(110, 130, 3)}, Downvotes: []Range{}}},
		{"a downvote overlapping your own upvote is dropped, whatever the order",
			OwnReports{Upvotes: []Range{r(100, 120, 2)}, Downvotes: []Range{r(110, 130, 2), r(300, 320, 2), r(100, 120, 1)}},
			OwnReports{Upvotes: []Range{r(100, 120, 2)}, Downvotes: []Range{r(100, 120, 1), r(300, 320, 2)}}},
		{"downvotes merge like upvotes",
			OwnReports{Downvotes: []Range{r(10, 20, 1), r(20, 30, 1)}},
			OwnReports{Upvotes: []Range{}, Downvotes: []Range{r(10, 30, 1)}}},
		{"merged pieces are cut to the cap",
			OwnReports{Upvotes: []Range{r(0, segments.MaxReportSeconds, 1), r(segments.MaxReportSeconds, segments.MaxReportSeconds+300, 1)}},
			OwnReports{Upvotes: []Range{r(0, segments.MaxReportSeconds, 1)}, Downvotes: []Range{}}},
		{"a downvote past where your own upvote is cut is kept",
			OwnReports{Upvotes: []Range{r(0, segments.MaxReportSeconds+300, 1)}, Downvotes: []Range{r(segments.MaxReportSeconds+100, segments.MaxReportSeconds+200, 1)}},
			OwnReports{Upvotes: []Range{r(0, segments.MaxReportSeconds, 1)}, Downvotes: []Range{r(segments.MaxReportSeconds+100, segments.MaxReportSeconds+200, 1)}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := c.in.Normalize(); !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got %+v, want %+v", got, c.want)
			}
		})
	}
}

// `n` scenes a minute apart, and `n` pieces of one scene end to end.
func separate(n int) []Range {
	out := make([]Range, n)
	for i := range out {
		out[i] = r(float64(i*60), float64(i*60+10), 1)
	}
	return out
}

func touching(n int) []Range {
	out := make([]Range, n)
	for i := range out {
		out[i] = r(float64(i*2), float64(i*2+2), 1)
	}
	return out
}

func TestOwnReportsValidate(t *testing.T) {
	limit := segments.MaxReportSeconds
	cases := []struct {
		name string
		own  OwnReports
		err  string // substring; empty = valid
	}{
		{"valid", OwnReports{Upvotes: []Range{r(0, 10, 1)}, Downvotes: []Range{r(20, 30, 3)}}, ""},
		{"empty", OwnReports{}, ""},
		{"bad severity", OwnReports{Upvotes: []Range{r(0, 10, 4)}}, "severity"},
		{"negative start", OwnReports{Downvotes: []Range{r(-1, 10, 1)}}, "negative"},
		{"end at the start", OwnReports{Upvotes: []Range{r(10, 10, 1)}}, "after start"},
		{"end before start", OwnReports{Upvotes: []Range{r(10, 5, 1)}}, "after start"},
		{"shorter than a hundredth", OwnReports{Upvotes: []Range{r(1.001, 1.004, 1)}}, "after start"},
		{"past a day", OwnReports{Upvotes: []Range{r(0, MaxTimeSeconds+1, 1)}}, "24 hours"},
		{"longer than the cap (cut when normalized)", OwnReports{Upvotes: []Range{r(0, limit+1, 1)}}, ""},
		{"too many reports", OwnReports{Upvotes: separate(MaxOwnReports + 1)}, "At most"},
		{"pieces of one scene count once", OwnReports{Upvotes: touching(MaxOwnReports + 10)}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := c.own.Validate()
			if c.err == "" && err != nil {
				t.Fatalf("unexpected error %v", err)
			}
			if c.err != "" && (err == nil || !strings.Contains(err.Error(), c.err)) {
				t.Fatalf("got %v, want an error containing %q", err, c.err)
			}
		})
	}
}

func ptr(n int) *int { return &n }

// Your reports follow you to another site when it lists the episode the same way, episode title included.
func TestOwnReportsOf(t *testing.T) {
	listed := func(platform, title string, season, episode int, episodeTitle string) listing.Listing {
		l, err := listing.New(platform, listing.KindShow, title, ptr(season), ptr(episode), episodeTitle)
		if err != nil {
			t.Fatal(err)
		}
		return l
	}
	viewing := listed("hbomax", "Show", 1, 1, "Pilot")
	reports := []segments.Report{
		{ReporterHash: "me", Severity: 2, Start: 100, End: 120, Upvote: true, Listing: listed("netflix", "Show", 1, 1, "Pilot")},
		{ReporterHash: "me", Severity: 1, Start: 300, End: 320, Listing: listed("hbomax", "Show", 1, 1, "")},
		{ReporterHash: "me", Severity: 2, Start: 100, End: 120, Upvote: true, Listing: listed("netflix", "Show", 1, 2, "")},
		{ReporterHash: "me", Severity: 2, Start: 100, End: 120, Upvote: true, Listing: listed("netflix", "Other Show", 1, 1, "")},
		{ReporterHash: "other", Severity: 2, Start: 100, End: 120, Upvote: true, Listing: listed("hbomax", "Show", 1, 1, "")},
	}
	got := OwnReportsOf(segments.ForListing(reports, viewing), "me")
	want := OwnReports{Upvotes: []Range{r(100, 120, 2)}, Downvotes: []Range{r(300, 320, 1)}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}
