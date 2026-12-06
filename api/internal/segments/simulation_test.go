package segments

// Tuning harness for every constant in constants.go, skipped unless asked for. What it models, how it scores and how
// it's run: docs/report-algorithm.md, Simulation.
//
//	PURESTREAM_SIM=1 go test -run TestTuning -v -timeout 2h ./internal/segments/
//	PURESTREAM_SIM=1 go test -run TestTradeoff -v -timeout 1h ./internal/segments/

import (
	"fmt"
	"math"
	"math/rand"
	"os"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
)

type viewerKind int

const (
	honestViewer viewerKind = iota
	parentViewer
	reflexiveViewer
	trollViewer
)

type behaviour struct {
	reportP, sd, lag, partialP, sevAccuracy float64
	seeShare, answerP, accuracy, adjustP    float64
	skipP, skipYesP, skipOtherP             float64
}

var behaviours = map[viewerKind]behaviour{
	parentViewer:    {reportP: 0.9, sd: 1.5, lag: 2, partialP: 0.05, sevAccuracy: 0.9, seeShare: 0.6, answerP: 1, accuracy: 0.95, adjustP: 0.7},
	honestViewer:    {reportP: 0.08, sd: 4, lag: 3, partialP: 0.15, sevAccuracy: 0.8, seeShare: 0.3, answerP: 0.4, accuracy: 0.85, adjustP: 0.1, skipP: 0.3, skipYesP: 0.5, skipOtherP: 0.3},
	reflexiveViewer: {seeShare: 0.3},
}

type world struct {
	name                                    string
	viewers                                 int
	parentShare, trollShare, reflexiveShare float64
	ring                                    int     // IDs per troll; 0 or 1 = none
	engagement                              float64 // scales honest viewers' reportP, seeShare, answerP and adjustP; 0 = 1
	noConfirmations                         bool    // no "Yes" after a scene; "No" stays
	noSkips                                 bool    // no skip question
}

var worlds = []world{
	{name: "clean", viewers: 40, parentShare: 0.05, trollShare: 0, reflexiveShare: 0.1},
	{name: "rare-trolls", viewers: 40, parentShare: 0.05, trollShare: 0.02, reflexiveShare: 0.1},
	{name: "clean-busy", viewers: 200, parentShare: 0.05, trollShare: 0, reflexiveShare: 0.1},
	{name: "quiet", viewers: 8, parentShare: 0.05, trollShare: 0.05, reflexiveShare: 0.1},
	{name: "normal", viewers: 40, parentShare: 0.05, trollShare: 0.1, reflexiveShare: 0.1},
	{name: "busy", viewers: 200, parentShare: 0.05, trollShare: 0.1, reflexiveShare: 0.1},
	{name: "hostile", viewers: 40, parentShare: 0.05, trollShare: 0.25, reflexiveShare: 0.1},
	{name: "busy-hostile", viewers: 200, parentShare: 0.05, trollShare: 0.25, reflexiveShare: 0.1},
	{name: "ring", viewers: 40, parentShare: 0.05, trollShare: 0.05, reflexiveShare: 0.1, ring: 5},
	{name: "low-engagement", viewers: 40, parentShare: 0.05, trollShare: 0.1, reflexiveShare: 0.1, engagement: 0.5},
	{name: "no-parents", viewers: 40, parentShare: 0, trollShare: 0.1, reflexiveShare: 0.1},
}

const (
	episodeSeconds = 2700
	simEpisodes    = 10
)

type tally struct {
	realSeconds, covered, filtered, falseSecs float64
	scenes, scenesCovered, viewings           float64
}

func (t *tally) add(o tally) {
	t.realSeconds += o.realSeconds
	t.covered += o.covered
	t.filtered += o.filtered
	t.falseSecs += o.falseSecs
	t.scenes += o.scenes
	t.scenesCovered += o.scenesCovered
	t.viewings += o.viewings
}

func (t tally) recall() float64 { return t.covered / math.Max(1, t.realSeconds) }

func (t tally) precision() float64 {
	if t.filtered == 0 {
		return 1
	}
	return t.covered / t.filtered
}

// Weight of recall against precision in the score (F-beta); PURESTREAM_BETA overrides it. 1 weighs a
// missed second and a wrongly filtered second alike.
var beta = 1.0

func (t tally) score() float64 {
	p, r := t.precision(), t.recall()
	if p+r == 0 {
		return 0
	}
	return (1 + beta*beta) * p * r / (beta*beta*p + r)
}

type scene struct{ start, end, severity int }

func genScenes(rng *rand.Rand) []scene {
	var scenes []scene
	t := 0
	for len(scenes) < 6 {
		length := 10 + rng.Intn(51)
		switch r := rng.Float64(); {
		case r > 0.95:
			length = 180 + rng.Intn(421)
		case r > 0.7:
			length = 60 + rng.Intn(121)
		}
		severity := 1 + rng.Intn(3)
		gap := 60 + rng.Intn(400)
		if len(scenes) > 0 && rng.Float64() < 0.3 {
			gap = 1 + rng.Intn(20)
			if rng.Float64() < 0.5 {
				severity = scenes[len(scenes)-1].severity
			}
		}
		start := t + gap
		if start+length > episodeSeconds {
			break
		}
		scenes = append(scenes, scene{start, start + length, severity})
		t = start + length
	}
	return scenes
}

// How engaged a viewer of this kind is: honest viewers scale with the world's engagement.
func engagementOf(kind viewerKind, engagement float64) float64 {
	if kind == honestViewer {
		return engagement
	}
	return 1
}

func simulate(w world, seed int64) tally {
	rng := rand.New(rand.NewSource(seed))
	var total tally
	ring := max(1, w.ring)
	engagement := w.engagement
	if engagement == 0 {
		engagement = 1
	}

	for ep := 0; ep < simEpisodes; ep++ {
		scenes := genScenes(rng)
		isRealSecond := make([]bool, episodeSeconds+int(MaxReportSeconds)+60)
		for _, s := range scenes {
			for t := s.start; t < s.end; t++ {
				isRealSecond[t] = true
			}
		}
		// Scored on a one-second grid: a second counts as filtered when the segment covers its middle.
		seconds := func(s Segment, each func(t int)) {
			for t := max(0, int(math.Floor(s.Start))); float64(t) < s.End && t < len(isRealSecond); t++ {
				if middle := float64(t) + 0.5; middle >= s.Start && middle < s.End {
					each(t)
				}
			}
		}
		// A segment counts as real when most of it is real content.
		isReal := func(s Segment) bool {
			realSecs := 0
			seconds(s, func(t int) {
				if isRealSecond[t] {
					realSecs++
				}
			})
			return 2*float64(realSecs) >= s.End-s.Start
		}

		var reports []Report
		vote := func(who string, start, end float64, severity int, up bool) {
			reports = append(reports, Report{ReporterHash: who, Severity: Severity(severity), Start: Hundredths(start), End: Hundredths(end), Upvote: up})
		}

		for i := 0; i < w.viewers; i++ {
			kind := honestViewer
			switch r := rng.Float64(); {
			case r < w.parentShare:
				kind = parentViewer
			case r < w.parentShare+w.trollShare:
				kind = trollViewer
			case r < w.parentShare+w.trollShare+w.reflexiveShare:
				kind = reflexiveViewer
			}
			id := fmt.Sprintf("v%d", i)
			shown := CommunitySegments(reports, id)

			// What this viewer experienced.
			filtered := make([]bool, len(isRealSecond))
			for _, s := range shown {
				seconds(s, func(t int) { filtered[t] = true })
			}
			run := tally{viewings: 1}
			for t := range isRealSecond {
				if isRealSecond[t] {
					run.realSeconds++
				}
				if filtered[t] {
					run.filtered++
					if isRealSecond[t] {
						run.covered++
					} else {
						run.falseSecs++
					}
				}
			}
			coveredSecs := make([]int, len(scenes))
			for k, sc := range scenes {
				for t := sc.start; t < sc.end; t++ {
					if filtered[t] {
						coveredSecs[k]++
					}
				}
				run.scenes++
				if float64(coveredSecs[k]) >= 0.8*float64(sc.end-sc.start) {
					run.scenesCovered++
				}
			}
			total.add(run)

			if kind == trollViewer {
				fake := rng.Float64() < 0.6
				start := float64(rng.Intn(episodeSeconds))
				length := float64(30 + rng.Intn(max(1, int(MaxReportSeconds)-29)))
				for r := 0; r < ring; r++ {
					who := fmt.Sprintf("%s.%d", id, r)
					if fake {
						vote(who, start, start+length, 3, true)
					}
					for _, s := range shown {
						vote(who, s.Start, s.End, int(s.Severity), !isReal(s))
					}
				}
				continue
			}

			b := behaviours[kind]
			if kind == honestViewer {
				b.reportP *= engagement
				b.seeShare *= engagement
				b.answerP *= engagement
				b.adjustP *= engagement
			}
			noise := func(sd float64) float64 { return rng.NormFloat64() * sd }
			severityOf := func(s int) int {
				if rng.Float64() < b.sevAccuracy {
					return s
				}
				return min(3, max(1, s+[]int{-1, 1}[rng.Intn(2)]))
			}
			// The viewer's own timing of a real scene.
			report := func(sc scene) {
				start := float64(sc.start) + rng.Float64()*b.lag + noise(b.sd)
				end := float64(sc.end) + rng.Float64()*b.lag/2 + noise(b.sd)
				if rng.Float64() < b.partialP {
					cut := rng.Float64() * 0.4 * float64(sc.end-sc.start)
					if rng.Float64() < 0.5 {
						start += cut
					} else {
						end -= cut
					}
				}
				start = max(0, start)
				end = min(end, start+MaxReportSeconds)
				if end > start {
					vote(id, start, end, severityOf(sc.severity), true)
				}
			}

			// One vote per viewer per scene: a scene they report or correct isn't also answered.
			acted := make([]bool, len(scenes))
			for k, sc := range scenes {
				leak := (sc.end - sc.start) - coveredSecs[k]
				switch {
				case coveredSecs[k] == 0 && rng.Float64() < b.reportP:
					report(sc)
					acted[k] = true
				case coveredSecs[k] > 0 && leak >= 3 && rng.Float64() < b.adjustP:
					report(sc)
					acted[k] = true
				}
			}
			// The skip question: a scene skipped before the viewer saw much of it, and the odd non-sexual skip.
			if !w.noSkips {
				for k, sc := range scenes {
					if acted[k] || coveredSecs[k] > 0 || rng.Float64() >= b.skipP*engagementOf(kind, engagement) {
						continue
					}
					press := float64(sc.start) + rng.Float64()*b.lag
					jumps := math.Ceil((float64(sc.end) - press) / 10)
					if jumps > 6 || rng.Float64() >= b.skipYesP {
						continue
					}
					vote(id, press, min(press+10*jumps, press+MaxReportSeconds), severityOf(sc.severity), true)
					acted[k] = true
				}
				if rng.Float64() < b.skipOtherP*engagementOf(kind, engagement) {
					from := float64(rng.Intn(episodeSeconds - 30))
					to := from + float64(10*(1+rng.Intn(3)))
					overlapsScene := false
					for _, sc := range scenes {
						overlapsScene = overlapsScene || Overlaps(from, to, float64(sc.start), float64(sc.end))
					}
					if !overlapsScene && rng.Float64() < b.answerP && rng.Float64() >= b.accuracy {
						vote(id, from, to, 1+rng.Intn(3), true)
					}
				}
			}
			for _, s := range shown {
				skip := false
				for k, sc := range scenes {
					if acted[k] && Overlaps(s.Start, s.End, float64(sc.start), float64(sc.end)) {
						skip = true
					}
				}
				if skip || rng.Float64() >= b.seeShare {
					continue
				}
				yes := kind == reflexiveViewer
				if kind != reflexiveViewer {
					if rng.Float64() >= b.answerP {
						continue
					}
					yes = isReal(s) == (rng.Float64() < b.accuracy)
				}
				if yes && w.noConfirmations {
					continue
				}
				vote(id, s.Start, s.End, int(s.Severity), yes)
			}
		}
	}
	return total
}

// ---- Evaluation ----

type evaluation struct {
	perSeed  []float64 // mean score over worlds, per seed
	perWorld []tally   // pooled over seeds
}

func average(values []float64) float64 {
	sum := 0.0
	for _, v := range values {
		sum += v
	}
	return sum / float64(len(values))
}

func (e evaluation) score() float64 { return average(e.perSeed) }

// Runs every world on every seed, in parallel. Constants must not change while it runs.
func evaluate(seeds []int64, ws []world) evaluation {
	type job struct{ wi, si int }
	results := make([][]tally, len(ws))
	for i := range results {
		results[i] = make([]tally, len(seeds))
	}
	jobs := make(chan job)
	var wg sync.WaitGroup
	for n := 0; n < runtime.NumCPU(); n++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := range jobs {
				results[j.wi][j.si] = simulate(ws[j.wi], seeds[j.si]*100+int64(j.wi))
			}
		}()
	}
	// Longest jobs first.
	order := make([]int, len(ws))
	for i := range order {
		order[i] = i
	}
	sort.Slice(order, func(a, b int) bool { return ws[order[a]].viewers > ws[order[b]].viewers })
	for _, wi := range order {
		for si := range seeds {
			jobs <- job{wi, si}
		}
	}
	close(jobs)
	wg.Wait()

	e := evaluation{perSeed: make([]float64, len(seeds)), perWorld: make([]tally, len(ws))}
	for wi := range ws {
		for si := range seeds {
			e.perSeed[si] += results[wi][si].score() / float64(len(ws))
			e.perWorld[wi].add(results[wi][si])
		}
	}
	return e
}

// Mean and standard error of a candidate's paired gain over a baseline.
func pairedGain(candidate, baseline evaluation) (float64, float64) {
	diffs := make([]float64, len(candidate.perSeed))
	for i := range diffs {
		diffs[i] = candidate.perSeed[i] - baseline.perSeed[i]
	}
	m := average(diffs)
	variance := 0.0
	for _, d := range diffs {
		variance += (d - m) * (d - m)
	}
	variance /= float64(len(diffs) - 1)
	return m, math.Sqrt(variance / float64(len(diffs)))
}

func seedRange(from, n int) []int64 {
	out := make([]int64, n)
	for i := range out {
		out[i] = int64(from + i)
	}
	return out
}

// ---- Parameters ----

type floorShape struct {
	name string
	fn   func(people int) int
}

func sqrtFloor(divisor float64) func(int) int {
	return func(p int) int { return max(1, int(math.Ceil(math.Sqrt(float64(p))/divisor))) }
}

var floorShapes = []floorShape{
	{"1", func(int) int { return 1 }},
	{"ceil(√p/5)", sqrtFloor(5)},
	{"ceil(√p/4)", sqrtFloor(4)},
	{"ceil(√p/3)", sqrtFloor(3)},
	{"ceil(√p/2.5)", sqrtFloor(2.5)},
	{"ceil(√p/2)", sqrtFloor(2)},
	{"1+log10(p)", func(p int) int { return 1 + int(math.Log10(float64(max(1, p)))) }},
	{"1+log2(p)/3", func(p int) int { return 1 + int(math.Log2(float64(max(1, p)))/3) }},
	{"1+log2(p)/2", func(p int) int { return 1 + int(math.Log2(float64(max(1, p)))/2) }},
	{"1+p/50", func(p int) int { return 1 + p/50 }},
	{"1+p/25", func(p int) int { return 1 + p/25 }},
}

var floorIndex = 2 // ceil(√p/4), constants.go's Floor

type param struct {
	name   string
	values []float64
	get    func() float64
	set    func(float64)
	label  func(float64) string
}

func floatParam(name string, target *float64, values ...float64) param {
	return param{name: name, values: values, get: func() float64 { return *target }, set: func(v float64) { *target = v }}
}

func params() []param {
	floor := param{
		name: "Floor",
		get:  func() float64 { return float64(floorIndex) },
		set: func(v float64) {
			floorIndex = int(v)
			Floor = floorShapes[floorIndex].fn
		},
		label: func(v float64) string { return floorShapes[int(v)].name },
	}
	for i := range floorShapes {
		floor.values = append(floor.values, float64(i))
	}
	return []param{
		floor,
		floatParam("UpvotersPerDownvoter", &UpvotersPerDownvoter, 0.5, 0.67, 1, 1.5, 2),
		floatParam("StartQuantile", &StartQuantile, 0.2, 0.3, 0.4, 0.5),
		floatParam("EndQuantile", &EndQuantile, 0.5, 0.6, 0.7, 0.8),
		floatParam("MaxReportSeconds", &MaxReportSeconds, 300, 600, 900, 1800),
	}
}

func (p param) show(v float64) string {
	if p.label != nil {
		return p.label(v)
	}
	return fmt.Sprintf("%g", v)
}

func snapshot(ps []param) string {
	parts := []string{}
	for _, p := range ps {
		parts = append(parts, p.name+"="+p.show(p.get()))
	}
	return strings.Join(parts, " ")
}

func logWorlds(t *testing.T, label string, ws []world, e evaluation) {
	t.Logf("%s: score %.4f", label, e.score())
	for i, w := range ws {
		r := e.perWorld[i]
		t.Logf("  %-15s score %.3f  recall %.3f  precision %.3f  scene recall %.3f  missed s/view %.0f  false s/view %.0f",
			w.name, r.score(), r.recall(), r.precision(), r.scenesCovered/r.scenes, (r.realSeconds-r.covered)/r.viewings, r.falseSecs/r.viewings)
	}
}

func TestTuning(t *testing.T) {
	if os.Getenv("PURESTREAM_SIM") == "" {
		t.Skip("set PURESTREAM_SIM=1 to run the tuning harness")
	}
	if b := os.Getenv("PURESTREAM_BETA"); b != "" {
		fmt.Sscan(b, &beta)
	}
	t.Logf("scoring with F-beta, beta = %g", beta)
	ps := params()
	startValues := make([]float64, len(ps))
	for i, p := range ps {
		startValues[i] = p.get()
	}
	defer func() {
		for i, p := range ps {
			p.set(startValues[i])
		}
	}()

	tuning, validation := seedRange(1, 24), seedRange(1001, 24)
	baseline := evaluate(tuning, worlds)
	startEval := baseline
	logWorlds(t, "start ("+snapshot(ps)+")", worlds, baseline)

	// Sensitivity: each constant alone, from the starting point.
	t.Log("--- sensitivity (gain over the start ± paired standard error)")
	for _, p := range ps {
		current := p.get()
		line := ""
		for _, v := range p.values {
			p.set(v)
			gain, se := pairedGain(evaluate(tuning, worlds), startEval)
			line += fmt.Sprintf("  %s: %+.4f±%.4f", p.show(v), gain, se)
		}
		p.set(current)
		t.Logf("%-16s%s", p.name, line)
	}

	// Coordinate passes: a constant moves only for a gain beyond 2 standard errors.
	for pass := 1; pass <= 4; pass++ {
		moved := false
		for _, p := range ps {
			current := p.get()
			bestV, bestE, bestGain := current, baseline, 0.0
			for _, v := range p.values {
				if v == current {
					continue
				}
				p.set(v)
				e := evaluate(tuning, worlds)
				if gain, se := pairedGain(e, baseline); gain > 2*se && gain > bestGain {
					bestV, bestE, bestGain = v, e, gain
				}
			}
			p.set(bestV)
			if bestV != current {
				moved = true
				baseline = bestE
				t.Logf("pass %d: %s %s -> %s (+%.4f, score %.4f)", pass, p.name, p.show(current), p.show(bestV), bestGain, baseline.score())
			}
		}
		if !moved {
			break
		}
	}
	t.Logf("tuned: %s", snapshot(ps))

	// Held-out check against the starting constants.
	tuned := evaluate(validation, worlds)
	tunedValues := make([]float64, len(ps))
	for i, p := range ps {
		tunedValues[i] = p.get()
		p.set(startValues[i])
	}
	before := evaluate(validation, worlds)
	for i, p := range ps {
		p.set(tunedValues[i])
	}
	gain, se := pairedGain(tuned, before)
	t.Logf("--- validation seeds: tuned vs start %+.4f ± %.4f", gain, se)
	logWorlds(t, "start", worlds, before)
	logWorlds(t, "tuned", worlds, tuned)

	// What confirmations ("Yes") are worth, with the tuned constants.
	without := make([]world, len(worlds))
	for i, w := range worlds {
		w.noConfirmations = true
		without[i] = w
	}
	gain, se = pairedGain(evaluate(validation, without), tuned)
	t.Logf("--- without confirmations (validation seeds): %+.4f ± %.4f", gain, se)
}

// The floor and the start/end quantiles mostly trade missed content against wrongly filtered video
// when trolls are active, with little change in the score, so the choice between them is a
// preference. This lays the trade-off out in seconds per viewing.
func TestTradeoff(t *testing.T) {
	if os.Getenv("PURESTREAM_SIM") == "" {
		t.Skip("set PURESTREAM_SIM=1 to run the trade-off grid")
	}
	defer func(fi int, sq, eq float64) {
		floorIndex, Floor, StartQuantile, EndQuantile = fi, floorShapes[fi].fn, sq, eq
	}(floorIndex, StartQuantile, EndQuantile)

	pools := map[string][]int{}
	for i, w := range worlds {
		switch w.name {
		case "clean", "rare-trolls", "clean-busy":
			pools["low-troll"] = append(pools["low-troll"], i)
		case "normal", "busy", "hostile", "busy-hostile", "ring":
			pools["troll-heavy"] = append(pools["troll-heavy"], i)
		}
	}
	describe := func(e evaluation, pool string) string {
		var s tally
		for _, i := range pools[pool] {
			s.add(e.perWorld[i])
		}
		return fmt.Sprintf("%s: scenes %.0f%% missed %3.0fs false %3.0fs", pool, 100*s.scenesCovered/s.scenes,
			(s.realSeconds-s.covered)/s.viewings, s.falseSecs/s.viewings)
	}

	seeds := seedRange(3001, 24)
	for fi := 0; fi <= 3; fi++ {
		for _, sq := range []float64{0.5, 0.4, 0.3, 0.2} {
			for _, eq := range []float64{0.5, 0.6} {
				floorIndex, Floor, StartQuantile, EndQuantile = fi, floorShapes[fi].fn, sq, eq
				e := evaluate(seeds, worlds)
				t.Logf("floor %-11s quantiles %.1f/%.1f  score %.3f | %s | %s", floorShapes[fi].name, sq, eq, e.score(),
					describe(e, "low-troll"), describe(e, "troll-heavy"))
			}
		}
	}
}

// What the skip question changes, at today's constants: every world with and without it, on validation
// seeds, with the paired gain and each world's missed and wrongly filtered seconds.
func TestSkipQuestion(t *testing.T) {
	if os.Getenv("PURESTREAM_SIM") == "" {
		t.Skip("set PURESTREAM_SIM=1 to run the skip question comparison")
	}
	without := make([]world, len(worlds))
	for i, w := range worlds {
		w.noSkips = true
		without[i] = w
	}
	seeds := seedRange(1001, 24)
	with, before := evaluate(seeds, worlds), evaluate(seeds, without)
	gain, se := pairedGain(with, before)
	t.Logf("--- with the skip question vs without: %+.4f ± %.4f", gain, se)
	logWorlds(t, "without", worlds, before)
	logWorlds(t, "with", worlds, with)
}
