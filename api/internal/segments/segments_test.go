package segments

import (
	"fmt"
	"reflect"
	"testing"
)

func up(who string, start, end float64, severity Severity) Report {
	return Report{ReporterHash: who, Severity: severity, Start: start, End: end, Upvote: true}
}

func down(who string, start, end float64, severity Severity) Report {
	return Report{ReporterHash: who, Severity: severity, Start: start, End: end}
}

func seg(start, end float64, severity Severity) Segment {
	return Segment{Start: start, End: end, Severity: severity}
}

func assertSegments(t *testing.T, got, want []Segment) {
	t.Helper()
	if len(got) == 0 && len(want) == 0 {
		return
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func reports(rs ...Report) []Report { return rs }

// Bystanders: people who voted elsewhere in the episode, to make it busy.
func bystanders(n int) []Report {
	out := make([]Report, n)
	for i := range out {
		out[i] = up(fmt.Sprintf("bystander%d", i), float64(2000+i*100), float64(2010+i*100), 1)
	}
	return out
}

// Each scene runs from the StartQuantile of its reports' starts to the EndQuantile of their ends.
func TestShape(t *testing.T) {
	input := reports(up("a", 100, 120, 2), up("b", 101, 121, 2), up("c", 99, 125, 2), up("d", 300, 320, 1), up("e", 301, 319, 1))
	assertSegments(t, CommunitySegments(input, ""), []Segment{seg(99.6, 121.8, 2), seg(300.3, 319.6, 1)})
}

// Reports that overlap or touch are one scene; any gap splits them.
func TestGrouping(t *testing.T) {
	assertSegments(t, CommunitySegments(reports(up("a", 100, 120, 2), up("b", 120, 140, 2)), ""), []Segment{seg(106, 132, 2)})
	assertSegments(t, CommunitySegments(reports(up("a", 100, 120, 2), up("b", 121, 140, 2)), ""), []Segment{seg(100, 120, 2), seg(121, 140, 2)})
	// A short report inside a long one doesn't end the scene early.
	input := reports(up("a", 100, 200, 2), up("b", 110, 120, 2), up("c", 150, 199, 2))
	if got := CommunitySegments(input, ""); len(got) != 1 {
		t.Fatalf("got %v, want one scene", got)
	}
}

// A downvote counts against the same-severity scene it overlaps, and removes it only when more than twice as many
// people downvoted it as upvoted it.
func TestDownvotes(t *testing.T) {
	no := func(n int) []Report {
		out := []Report{}
		for i := 0; i < n; i++ {
			out = append(out, down(fmt.Sprintf("n%d", i), 100, 120, 2))
		}
		return out
	}
	one := []Report{up("a", 100, 120, 2)}
	two := []Report{up("a", 100, 120, 2), up("b", 100, 120, 2)}
	assertSegments(t, CommunitySegments(append(no(2), one...), ""), []Segment{seg(100, 120, 2)})
	assertSegments(t, CommunitySegments(append(no(3), one...), ""), nil)
	assertSegments(t, CommunitySegments(append(no(4), two...), ""), []Segment{seg(100, 120, 2)})
	assertSegments(t, CommunitySegments(append(no(5), two...), ""), nil)
	// Another severity, or no overlap, isn't about it.
	assertSegments(t, CommunitySegments(append(no(3), up("a", 100, 120, 3), up("b", 120, 140, 2)), ""), []Segment{seg(100, 120, 3), seg(120, 140, 2)})
}

// A downvote is against one scene, the one it overlaps most: the extension only sends one scene's bounds, so a
// downvote spanning a whole film can't remove every scene in it.
func TestDownvoteAgainstOneScene(t *testing.T) {
	blanket := []Report{down("x", 0, 600, 2), down("y", 0, 600, 2), down("z", 0, 600, 2)}
	scenes := []Report{up("a", 100, 130, 2), up("b", 300, 360, 2), up("c", 500, 530, 2)}
	assertSegments(t, CommunitySegments(append(blanket, scenes...), ""), []Segment{seg(100, 130, 2), seg(500, 530, 2)})

	// A "No" whose bounds run a little into the next scene is about the one it covers.
	no := []Report{down("x", 100, 125, 2), down("y", 100, 125, 2), down("z", 100, 125, 2)}
	assertSegments(t, CommunitySegments(append(no, up("a", 100, 120, 2), up("b", 122, 150, 2)), ""), []Segment{seg(122, 150, 2)})
}

// Every person counts once, however many reports they have in a scene.
func TestOneVotePerPerson(t *testing.T) {
	input := reports(up("a", 100, 120, 2), up("a", 101, 121, 2), down("b", 100, 120, 2), down("c", 100, 120, 2), down("d", 100, 120, 2))
	assertSegments(t, CommunitySegments(input, ""), nil)
}

// The floor grows with the number of people voting in the episode, not with reports.
func TestFloor(t *testing.T) {
	// 31 people: a scene needs 2.
	busy := append(bystanders(30), up("lone", 100, 120, 2))
	got := CommunitySegments(busy, "")
	for _, s := range got {
		if s.Start == 100 {
			t.Fatalf("a lone report in a busy episode filtered: %v", got)
		}
	}
	busy = append(busy, up("second", 100, 120, 2))
	if got := CommunitySegments(busy, ""); got[0] != seg(100, 120, 2) {
		t.Fatalf("a second report in a busy episode didn't filter: %v", got)
	}

	// One person's 17 scenes: one voter, so the floor is 1 and every scene passes. Counted by reports (17), the
	// floor would be 2 and none would.
	var many []Report
	for s := 0; s < 17; s++ {
		many = append(many, up("one", float64(s*300), float64(s*300+30), 2))
	}
	if got := len(CommunitySegments(many, "")); got != 17 {
		t.Fatalf("got %d segments, want 17", got)
	}
}

// A downvoter counts once against a scene, however many of their downvotes fall in it.
func TestDownvoterCountsOnce(t *testing.T) {
	input := reports(up("a", 100, 200, 2), down("x", 110, 120, 2), down("x", 130, 140, 2), down("x", 150, 160, 2))
	assertSegments(t, CommunitySegments(input, ""), []Segment{seg(100, 200, 2)})
}

func TestSeveritiesAreIndependent(t *testing.T) {
	input := reports(up("a", 100, 300, 1), up("b", 150, 160, 3))
	assertSegments(t, CommunitySegments(input, ""), []Segment{seg(100, 300, 1), seg(150, 160, 3)})
}

func TestCommunityExcludesRequester(t *testing.T) {
	input := reports(up("me", 100, 120, 2), up("other", 300, 320, 2))
	assertSegments(t, CommunitySegments(input, "me"), []Segment{seg(300, 320, 2)})
}

func Example() {
	input := reports(up("a", 100, 140, 2), up("b", 102, 138, 2), up("c", 98, 141, 2), down("d", 100, 140, 2))
	fmt.Println(CommunitySegments(input, ""))
	// Output: [{99.2 140.2 2}]
}
