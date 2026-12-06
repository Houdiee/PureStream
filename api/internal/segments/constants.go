// Package segments turns stored reports into filtered segments. Specification:
// docs/report-algorithm.md.
package segments

import "math"

// Chosen with the tuning harness (simulation_test.go); the spec's Constants table gives the reason
// for each. Variables, not constants, only so the harness can sweep them.
var (
	// Longest single report, either type, and longest merged run of one person's touching reports.
	MaxReportSeconds = 600.0

	// Where a scene starts and ends: these quantiles of its reports' starts and ends. Reporters
	// react late, so the start sits early and the end a little late.
	StartQuantile = 0.3
	EndQuantile   = 0.6

	// Upvoters needed per downvoter for a scene to stay: 0.5 means it's only removed when more than
	// twice as many people downvoted it as upvoted it. A downvote counts against one scene: the one of its
	// severity it overlaps most.
	UpvotersPerDownvoter = 0.5

	// People who must upvote a scene for it to be filtered, from the number of different people with
	// reports for the listing: 1 up to 16, 2 up to 64, 3 up to 144, 4 up to 256.
	Floor = func(people int) int { return max(1, int(math.Ceil(math.Sqrt(float64(people))/4))) }
)
