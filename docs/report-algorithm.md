# Report algorithm

How everyone's reports become the segments playback filters: which reports apply to what's playing, how they're
grouped and judged, and every constant with how it was measured. Read the root [`AGENTS.md`](../AGENTS.md) first.

## Overview

It runs on the API; the extension only ever sees finished segments, never other people's reports.

- **Same-severity upvotes that overlap or touch form a scene;** it runs from the 0.3 quantile of its starts to the 0.6
  quantile of its ends (reporters react late).
- **Every person counts once.** A scene is filtered when at least the floor of people upvoted it and no more than twice
  as many downvoted it.
- **Every constant was measured** with a tuning harness (paired seeds, held-out validation). Change one only for a gain
  beyond 2 standard errors that holds on the validation seeds.

## Layout

- `api/internal/listing/`: which reports apply (`Applies`), title normalization, validation of the listing (tests in
  `listing_test.go`).
- `api/internal/segments/` (pure Go): the algorithm, its unit tests (`segments_test.go`) and the tuning harness
  (`simulation_test.go`).
- `api/internal/report/report.go`: a viewer's own reports (`OwnReports`), their validation, and the
  one-vote-per-scene rule (tests in `report_test.go`).
- `api/internal/repository/report.go`: storage.
- `api/cmd/api/api_test.go`: the API end to end on a throwaway database.
- `extension/src/scenes/scene-rules.ts` and `scene-store.ts`: what applies to the viewer, and saving their reports.

## Principles

| #   | Principle                                      | Consequence                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1  | **Everyone counts once.**                      | A scene's support is the number of different people who upvoted it.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| P2  | **Your reports apply to you first.**           | What you share (report, confirm, correct, answer "No") is stored as your reports and counts for everyone; what you keep personal stays in your browser. Both apply to you at once, whatever the community decides.                                                                                                                                                                                                                                                                   |
| P3  | **One vote per person per scene.**             | Saving merges a person's overlapping or touching reports of the same kind (_Saving your reports_).                                                                                                                                                                                                                                                                                                                                                                                   |
| P4  | **Order doesn't matter.**                      | Segments are computed from the reports that exist when they're requested. Nothing is stored about how others judged a report.                                                                                                                                                                                                                                                                                                                                                        |
| P5  | **Severity layers are independent.**           | Each severity is grouped and judged separately, so a Severity 3 moment never merges into a Severity 1 scene.                                                                                                                                                                                                                                                                                                                                                                         |
| P6  | **Silence isn't a vote.**                      | Viewers who say nothing aren't recorded. Most of them never saw the scene, because it was skipped.                                                                                                                                                                                                                                                                                                                                                                                   |
| P7  | **Every number is measured.**                  | Each constant was chosen with the tuning harness (_Simulation_). Where the harness can't decide, the trade-off is laid out and the choice recorded.                                                                                                                                                                                                                                                                                                                                  |
| P8  | **Shared only by choice, only from watching.** | A change reaches everyone only when the viewer shares it, which is the default in the scene editor and always so for the after-scene prompts and the skip question (the viewer saw the scene begin, then chose to skip it). A severity changed just for the viewer is a setting on the scene (an override), not a report. Anything else (a "Just me" report, the scene manager) stays in their browser, so taste never enters the community as if it were a claim about the episode. |

## Terms

- **Report:** `(listing, platform, severity, start, end, upvote)`, stored with the hash of the
  reporter's ID, when it was made (`created_at`) and the extension version that saved it (`extension_version`).
  - An **upvote** says "this range contains content at this severity".
  - A **downvote** says "it doesn't".
  - Times are seconds to the hundredth; ranges are half-open `[start, end)`.
- **Listing:** what's playing as the site shows it: its kind (movie or show), the title, the
  season and episode for a show, and the episode's own title when the site shows one. Titles are
  normalized (composed, lowercase letters with their marks and numbers of any script, one space between words); a
  generic episode
  title, the episode's number alone in any language or form ("Episode 3", "3", "Folge 3", "S1E3", "第3話"), counts
  as none.
- **Viewing context:** what a request is watching: the listing plus the platform it came from. The
  reports that apply to it are _Which reports apply_.
- **Own reports:** the requester's reports for one listing, `{ upvotes, downvotes }`, saved and returned
  as a whole: upvotes are their own segments, downvotes the community segments they marked as not
  there. They are ordinary reports.
- **Overlap:** `a.start < b.end && a.end > b.start`. Ranges that only **touch**
  (`a.end == b.start`) don't overlap.
- **People voting:** the number of different people with any report in the viewing context,
  requester excluded.

## Where reports come from

| Viewer action                                                                                                          | Stored as                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Report a scene (the report panel, "For Everyone")                                                                      | upvote with the viewer's timing                                                                                                |
| "Yes" on the question                                                                                                  | upvote with the segment's bounds                                                                                               |
| "No", then "Nothing sexual", on the question                                                                           | downvote with the segment's bounds                                                                                             |
| "No", then another severity, on the question                                                                           | as a severity fix in the editor: an upvote at that severity with the segment's bounds, and a downvote of the original          |
| "Flag as wrong" in the scene editor (someone else's scene)                                                             | downvote with the scene's bounds, as "No"; it exists because a skipped scene never gets the "No" prompt                        |
| Scene manager: Delete (a scene you reported), Revert (a fix)                                                           | deletes your report; Revert also deletes your downvote of the original                                                         |
| Scene manager: switching a scene you said "No" to back on                                                              | deletes that downvote                                                                                                          |
| The scene editor (from the scene manager or a toast's "Adjust"), "For Everyone": changing a scene's severity or timing | upvote with the new severity or timing; the original is downvoted if the new one no longer overlaps it (e.g. another severity) |

Everything else is **personal** (P8): kept in the browser for that viewer, never sent:

- the scene editor or report panel set to "Just me" (a severity change alone is a severity
  override, not a report);
- the scene manager: switching a scene off.

**Why personal reports exist:** a viewer stricter than the scale (one who filters a romantic hug)
would otherwise have only a shared report to express it, which is taste presented
as a claim: noise for everyone. "For" starts on "Everyone" every time
(defaults are sticky, so most reports stay shared), except when editing a scene that was already
just for the viewer.

**Where an override becomes a correction:** when it's shared. Any change can be made just for
yourself; only shared changes say something about the episode, and they come only from watching
it, so they say what someone actually saw.

- **"Yes" and "No"** are offered only after a segment the viewer saw or heard:
  - it was blurred, blacked out (sound and subtitles still play) or only muted;
  - the viewer's settings leave that severity unfiltered ("Nothing");
  - or they let it through with "Stop", or watched a skipped scene with "Watch it".
- **After a skip,** only "Watch it" and "Adjust" are offered: nothing was seen or heard.
- **The skip question** comes with the viewer's own short jump forward (5–30 s each, joined while they
  follow on within 3 s, the same toast counting up): "Did you skip a sexual scene? 10 s", answered with the severity. An answer is an upvote
  from 0.75 s before their first jump (`REACTION_S`: the scene was already showing while they reacted) to
  where they landed, extended in place by the jumps that follow on after it; its end overshoots the scene's by up to one jump. Not asked over a scene already known.
- **"Yes" is worth keeping:** without confirmations the harness scores 0.042 ± 0.004 lower
  (_Simulation_).
- **The skip question is worth having:** with it the harness scores 0.027 ± 0.005 higher on the
  validation seeds (`TestSkipQuestion`), better in 10 of 11 worlds. Scene recall rises most where
  reports are scarce (quiet 0.29 → 0.42, no-parents 0.53 → 0.72); clean-busy dips (0.949 → 0.944),
  from skip ends overshooting and the odd wrong "Yes".

## Saving your reports

`PUT /listings/{movie|show}/reports?platform=&title=&season=&episode=&episode_title=` makes the
reporter's set for that listing the saved set, in one transaction: their reports that apply to it (_Which reports
apply_), and on the same site every report for that episode, whatever episode title it was filed under (a site shows
one title per episode, so another means it was renamed or misread). The body is `{ upvotes, downvotes }`. A stored
report that applies and is still in the set is kept as it was made, with its own site and episode title, so saving
from another site never relabels it; the rest are deleted and the new ones stored with this listing.

1. **Validation:**
   - severity 1–3;
   - `0 ≤ start < end` to the hundredth, the end within 24 hours;
   - at most `MaxOwnReports` reports, counted after merging (step 2), so pieces of one scene count once;
   - a known platform;
   - a title;
   - a show: season and episode, whole numbers from 1; a movie: neither, and no episode title;
   - a valid reporter ID and extension version (the headers);
   - a listing the reporter hasn't added to today counts towards `MaxListingsPerDay`, an episode once per site.
2. **One vote per scene (P3), whatever the order of the entries:**
   - Same-severity upvotes that overlap or touch merge into one, and so do downvotes.
     - _Why merge touching pieces:_ the same scene reported as 100–120 then 120–140 is one report.
       Kept as two, the quantiles would shrink it.
     - Reports from _different_ people are never merged. A continuation and an uncorroborated
       extension look the same, so the quantiles decide.
3. **Length cap:** every range is then cut to `MaxReportSeconds` (10 minutes) from its start.
   - _Why:_ a lone report counts in a quiet episode, so without a cap one report could blank a
     whole movie. It caps one report, not one person: _Known limitations_.
   - _Why cut after merging:_ touching pieces would otherwise get around the cap.
   - _Why cut instead of reject:_ the extension applies a change before it's saved. A rejected
     save would make every later save fail in the session. The extension's scene store applies the
     same cut, so the viewer sees what's saved.
4. **Still one vote per scene:** a downvote that overlaps the person's own same-severity upvote, as cut, is
   dropped. One past where their upvote was cut is kept: it's about a different stretch.

## Which reports apply (`listing.Applies` / `segments.ForListing`)

A report applies to what a viewer is watching when:

- **it's the same kind** (movie or show, from the URL path);
- **the site showed the same title** (the show, or the movie);
- **and the same season and episode** (a show);
- **and the episode titles fit the platforms:**
  - **same platform:** the episode titles agree where both are known; an unknown one never blocks;
  - **another platform:** a movie always shares; a show shares only when **both sides have a real
    episode title and they agree.** A missing or generic title doesn't count as agreeing across
    sites.

- **Why the site's title:** it's what the viewer sees, and each site tells its own titles apart by it.
- **Why the kind comes from the site:** only positive signs decide it (an episode line that parses,
  a site's own movie flag, an overlay that holds the title and nothing else). Every fetch asks for
  one kind, so reports filed under the wrong kind while a selector was broken never reach the
  real show once it reads as a show again.
- **Why real episode titles across sites:** sites number the same show differently (Netflix's
  Steel Ball Run S1 against another site's S6; DVD against broadcast order; Crunchyroll arcs that
  restart at E1), so matching numbers on another site could be a different episode. A generic
  title carries only the number, so it would "agree" on exactly those. Within one site the numbers
  are its own, so they suffice.
- **Platforms are kept on every report,** so offsets between sites' cuts of a title can be measured once
  data exists.

| Viewer                                    | Reports from                            | Shared?                                          |
| ----------------------------------------- | --------------------------------------- | ------------------------------------------------ |
| Netflix "STEEL BALL RUN JoJo's…" S1E3     | Netflix "JoJo's Bizarre Adventure" S1E3 | no: different title                              |
| Prime "The Mentalist" S1E1 "Pilot"        | Netflix "The Mentalist" S1E1 "Pilot"    | yes: real titles agree                           |
| Prime "The Office" S2E3, no episode title | HBO Max "The Office" S2E3               | no: another site needs real titles on both sides |
| Netflix "Crazy Rich Asians" (movie)       | Prime "Crazy Rich Asians" (movie)       | yes                                              |
| Site A "Firefly" S1E3 "Our Mrs. Reynolds" | site B "Firefly" S1E3 "Bushwhacked"     | no: episode titles differ                        |
| Netflix S1E3 "Episode 3"                  | Netflix S1E3, no title                  | yes: same site, a generic title counts as none   |

`ReportsForListing` reads the candidates (same kind, title, season and episode); `ForListing`
applies the platform and episode-title rule (`listing.Applies`).

## Computing segments

`GET /listings/{movie|show}/segments` (same query as the PUT) computes the segments from every
report that applies (_Which reports apply_) **except the requester's own**. It works on each
severity separately (P5).

### 1. Grouping

The upvotes are sorted by start, with the longer report first on a tie. A report joins the
current scene when it **overlaps or touches** it, meaning it starts at or before the scene's
furthest end so far. Any gap starts a new scene.

- _Why the furthest end so far:_ a short report nested inside a long one can't end the scene
  early.

### 2. Shape: quantiles of the reports

A scene runs from the **30th percentile of its reports' starts** (`StartQuantile`) to the
**60th percentile of their ends** (`EndQuantile`). Quantiles interpolate linearly between
neighbouring values, so 0.5 would be the ordinary median.

- _Why quantiles rather than min/max:_ min/max only widens as reports arrive, so one outlier would
  be locked in for good. With 10 people around 100–140, an 11th person's 100–700 moves the end
  by 0.6 s (see _How it scales_).
- _Why a little early and a little late:_ people press start after a scene has begun and stop
  after it ends. Sitting the start early recovers the seconds they miss. This trades a little more
  wrongly filtered time for less missed content; see _Choosing the trade-off_.
- _Why hundredths of a second, not whole seconds:_ rounding added up to a second of error to every
  report and segment, and made the extension's clock disagree with the player's. The viewer still
  sees whole seconds. Against whole seconds rounded outward, measured with reporters timed
  continuously (paired, 24 seeds each): tuning −0.0006 ± 0.0036, validation −0.0084 ± 0.0047, both
  within noise.

### 3. Validity

```
support = number of different people with an upvote in the scene
against = number of different people with a downvote against the scene
filtered ⇔ support ≥ Floor(people voting)   and   support ≥ UpvotersPerDownvoter × against
```

- **Downvotes:** with `UpvotersPerDownvoter` = 0.5, a scene is removed only when **more than twice as
  many** people downvoted it as upvoted it. One report survives two "No" answers; a third removes
  it.
  - _Why twice as many:_ trolls answer "No" to everything they're shown, while honest
    viewers only answer what they could see. A 2:1 bar kept real scenes filtered under attack. It
    was never worse in any world of the harness (no-troll worlds included) and much better under
    attack.
- **Which downvotes count:** each downvote is against one scene, the one of its severity it overlaps most. A "No"
  carries the bounds of the segment the viewer was shown, so it falls on the scene it was about. A downvote spanning
  several scenes (which the extension never sends) disputes only one of them, so no number of IDs can clear a title
  with a few long downvotes. It changed nothing in any world of the harness, whose viewers, like the extension, only
  downvote a scene's own bounds.
- **The floor:** `Floor(people) = ceil(√people / 4)`.

  | People voting | Floor |
  | ------------- | ----- |
  | up to 16      | 1     |
  | 17–64         | 2     |
  | 65–144        | 3     |
  | 145–256       | 4     |
  - _Why it counts people:_ a floor on the episode's reports would grow with _other_ scenes'
    reports, so well-reported episodes would stop filtering.
  - _Why a floor at all:_ a lone fake Skip is never seen, so nobody can dispute it. In a busy
    episode, a real scene that isn't filtered yet is soon reported by someone else.

### Output

Surviving scenes are kept to the hundredth of a second, with zero-length results dropped, and
sorted by start. Different severities may overlap; playback lets the highest severity win at each
moment.
The response is:

```json
{
  "segments": [{ "start": 100, "end": 140, "severity": 2 }],
  "own": { "upvotes": [{ "start": 98, "end": 141, "severity": 2 }], "downvotes": [] }
}
```

`own` holds the requester's own reports that apply, by the same rule as everyone's, so a report
made on another site comes back only where it would be shared. Other people's raw reports never
leave the server.

## How it scales (worked examples)

All of these come from the code (`segments_test.go` pins the key ones).

| Situation                                                                       | Result                                                                 |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| One report, 100–140, quiet episode                                              | filtered 100–140                                                       |
| 3 reports: 100–140, 102–142, 105–150                                            | 101.2–143.6 (the median would be 102–142)                              |
| 10 reports around 100–140 (starts 98–102, ends 138–142)                         | 99–140.4                                                               |
| the same 10 plus one outlier 100–700                                            | 99–141: the outlier moves the end by 0.6 s                             |
| 10 reporters who started and stopped 1–4 s late on a scene at 100–140           | 101.7–143                                                              |
| Two people report one scene in pieces: 100–120 and 120–140                      | 106–132 (pieces from different people shrink)                          |
| Two disagreeing reports: 100–300 and 150–160                                    | 115–244                                                                |
| One report (100–140) in an episode where 40 people voted                        | not filtered (floor 2); a second report (101–142) makes it 100.3–141.2 |
| 1 / 2 / 5 / 20 upvoters                                                         | removed at 3 / 5 / 11 / 41 downvoters                                  |
| Three downvotes on 0–600 against single reports at 100–130, 300–360 and 500–530 | only 300–360 removed (the one each overlaps most); the others stay     |
| One person's touching reports 0–600 and 600–900                                 | merged, then cut to 0–600                                              |

## Choosing the trade-off

Across all the worlds in the harness, the floor and the start/end quantiles **don't change the
overall score**: 32 combinations scored 0.62–0.64, with a standard error of about 0.005. They move
along a trade-off between missed content and clean video wrongly filtered while trolls are
active. The harness can't choose between them, so the choice is recorded here
(`TestTradeoff`, per viewing of a 45-minute episode):

| Setting                                              | Honest episodes: scenes caught · missed · wrongly filtered | Troll-heavy: missed · wrongly filtered |
| ---------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------- |
| Floor `ceil(√p/3)`, median                           | 79% · 79 s · 13 s                                          | 125 s · 5 min                          |
| **Floor `ceil(√p/4)`, quantiles 0.3 / 0.6 (chosen)** | **86% · 54 s · 17 s**                                      | **84 s · 9 min**                       |
| No floor, quantiles 0.2 / 0.6                        | 88% · 51 s · 20 s                                          | 74 s · 12 min                          |

The middle setting is the one used: most of the protection of "no floor" in honest
episodes, with a floor that still holds lone fakes back in busy ones.

**The length cap is the same kind of choice.** A tuning pass from the chosen set moves
`MaxReportSeconds` and nothing else, from 600 to 300: +0.016 ± 0.004 on held-out seeds. The
effect per viewing:

| Cap                 | Honest episodes: missed (clean · clean-busy) | Troll-heavy: wrongly filtered (normal · busy · busy-hostile) |
| ------------------- | -------------------------------------------- | ------------------------------------------------------------ |
| **10 min (chosen)** | **115 s · 29 s**                             | **201 s · 418 s · 865 s**                                    |
| 5 min               | 139 s · 55 s                                 | 112 s · 232 s · 564 s                                        |

A 5-minute cap halves trolls' reach, but cuts genuine 5–10 minute scenes short in honest
episodes. 10 minutes was kept, in line with the floor choice: fewer misses in honest episodes
first. Switch to 300 (and `MAX_REPORT_SECONDS` in the extension) if abuse turns out to be common.

## What each viewer sees (extension)

The API serves finished segments and the requester's own reports. The extension's scene store puts the viewer's own
reports and personal changes on top, for that viewer only, and saves them (`docs/extension.md`, _The scene store_).

## Constants

All in `api/internal/segments/constants.go`, except `MaxOwnReports`, `MaxListingsPerDay` and
`MaxNewReportersPerNetwork`, which are in `api/internal/report/report.go`. "Sensitivity" is the change in the harness score (F1, averaged over worlds) when that
constant alone is changed from the chosen set, ± its paired standard error.

| Constant                       | Value               | Used in               | Reason and sensitivity                                                                                                                                                        |
| ------------------------------ | ------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MaxReportSeconds`             | 600 (10 min)        | _Saving your reports_ | Caps what one report can filter. 900 loses 0.028 ± 0.004, 1800 loses 0.086. 300 would score +0.016 ± 0.004 on held-out seeds, but it's a trade-off (_Choosing the trade-off_) |
| `StartQuantile`, `EndQuantile` | 0.3, 0.6            | _Shape_               | _Choosing the trade-off_ (reporters start late; the median missed the opening seconds). From the chosen set, every value from 0.2 to 0.8 is within noise (±0.005)             |
| `UpvotersPerDownvoter`         | 0.5                 | _Validity_            | From the chosen set: a simple majority (1) loses 0.032 ± 0.004, 0.67 loses 0.023, and 1.5 and 2 lose 0.066 and 0.078                                                          |
| `Floor`                        | `ceil(√people / 4)` | _Validity_            | _Choosing the trade-off_. From the chosen set, every other shape scores lower: no floor −0.011 ± 0.003, `ceil(√p/3)` −0.003, `ceil(√p/2)` −0.018, `1 + log₂ p / 2` −0.041     |
| `MaxOwnReports`                | 50                  | _Saving your reports_ | Bounds a pathological body; a viewer has a handful per listing                                                                                                                |
| `MaxListingsPerDay`            | 50                  | _Saving your reports_ | Past anyone's viewing in a day, counting an episode once per site; one ID can't fill the database with made-up titles                                                         |
| `MaxNewReportersPerNetwork`    | 5                   | _Known limitations_   | New IDs a network brings in a day: one machine can't make endless IDs at once. Viewers sharing an address (a mobile carrier, a VPN) share the 5                               |

## Simulation

The tuning harness (`api/internal/segments/simulation_test.go`) is skipped unless asked for:

```sh
cd api && PURESTREAM_SIM=1 go test -run TestTuning -v -timeout 2h ./internal/segments/    # ~15 min
cd api && PURESTREAM_SIM=1 go test -run TestTradeoff -v -timeout 1h ./internal/segments/  # ~3 min
```

### How the tests are run

- **Paired seeds:** every candidate runs on the same seeds, and a difference counts only when it
  beats **2 paired standard errors**.
- **Tuning and validation seeds** are separate. The result is re-checked on 24 seeds it was never
  tuned on.
- **Sensitivity first:** each constant is swept alone and its curve logged, so flat constants are
  visible and can be removed. Then coordinate passes repeat until nothing moves.
- **Score:** F1 by default (`PURESTREAM_BETA` changes it), averaged over worlds, over what every viewer experienced on
  arrival, with recall (the share of real-content seconds filtered), precision (the share of filtered seconds that were
  real content), scene recall (the share of real scenes at least 80% filtered), and missed and wrongly filtered seconds
  per viewing alongside. Where the score is flat,
  `TestTradeoff` shows the trade-off in seconds for a person to choose.
- **Worlds cover the uncertainty instead of one guess:** 11 worlds, equally weighted.

  | World                               | Viewers per episode | Trolls                             |
  | ----------------------------------- | ------------------- | ---------------------------------- |
  | clean, rare-trolls, normal, hostile | 40                  | 0%, 2%, 10%, 25%                   |
  | clean-busy, busy, busy-hostile      | 200                 | 0%, 10%, 25%                       |
  | quiet                               | 8                   | 5%                                 |
  | ring                                | 40                  | 5%, each voting under 5 IDs        |
  | low-engagement                      | 40                  | 10%; honest viewers half as active |
  | no-parents                          | 40                  | 10%; no pre-watching parents       |

  Results are reported per world, so a setting that helps one kind of episode and hurts another is
  visible.

### World model

These are assumptions until there's real data.

- **Episodes** are 45 minutes with up to 6 real scenes:
  - lengths: 70% 10–60 s, 25% 1–3 min, 5% 3–10 min;
  - 30% follow the previous scene within 1–20 s, half of those at the same severity.
- **Viewers arrive in random order,** each seeing the segments served at that moment (computed without their own
  votes).
- **A leak** is a real scene partly filtered, with 3 s or more of it unfiltered: it's what "Adjusts a leak" (below)
  answers, with a report of the viewer's own.
- **Viewers:**

  | Kind         | Reports an unfiltered scene | Timing error (sd) | Reaction lag | Right severity | Sees a filtered segment | Answers | Correct | Adjusts a leak |
  | ------------ | --------------------------- | ----------------- | ------------ | -------------- | ----------------------- | ------- | ------- | -------------- |
  | Parents (5%) | 90%                         | 1.5 s             | ≤ 2 s        | 90%            | 60%                     | all     | 95%     | 70%            |
  | Honest       | 8%                          | 4 s               | ≤ 3 s        | 80%            | 30%                     | 40%     | 85%     | 10%            |
  - **Partial reports:** 5% of parents' reports and 15% of honest viewers' cover only part of the
    scene.
  - **Skippers:** an honest viewer skips a real scene nobody filtered and they didn't report with 30%
    probability, in 10 s jumps from their reaction until past its end (giving up past 6 jumps, a
    scrub), and answers the skip question "Yes" with 50%: a report from the press to the landing. (The
    extension now starts it 0.75 s before the press; the harness doesn't model that yet, so its
    skippers' reports start slightly late.)
    They also skip one non-sexual 10–30 s stretch in 30% of episodes, answered with their answer
    rate, wrongly "Yes" (1 − correct) at a random severity.
  - **Reflexive viewers** (10%) say "Yes" to whatever they see.
  - **Trolls** add a fake Severity 3 report of 30 s up to the cap in 60% of episodes. They say
    "No" to every real segment and "Yes" to fakes, ignoring what the extension offers.

- **One vote per viewer per scene:** a scene a viewer reports or corrects isn't also answered.
- **Timing** is continuous and kept to the hundredth, as the extension sends it. Scoring uses a
  one-second grid: a second counts as filtered when a segment covers its middle.

### Results

On 24 held-out seeds, per viewing of a 45-minute episode:

| World          | Scenes caught · missed · wrongly filtered |
| -------------- | ----------------------------------------- |
| clean          | 71% · 115 s · 10 s                        |
| clean-busy     | 93% · 29 s · 13 s                         |
| rare-trolls    | 71% · 112 s · 49 s                        |
| normal         | 70% · 127 s · 201 s                       |
| busy           | 90% · 39 s · 418 s                        |
| hostile        | 61% · 170 s · 462 s                       |
| busy-hostile   | 79% · 90 s · 865 s                        |
| ring           | 59% · 162 s · 155 s                       |
| low-engagement | 61% · 157 s · 242 s                       |
| no-parents     | 52% · 192 s · 212 s                       |
| quiet          | 28% · 302 s · 30 s                        |

**Caveats:**

- These numbers come from a model, not real viewers. The troll worlds drive the cap and the
  downvote ratio. The trade-off table drives the floor and the quantiles.
- Re-run once there's real data on report rates, how often viewers answer, and how many bad
  actors there are.
- Quiet episodes miss most content whatever the constants, because almost nobody reports. Only
  more reporters fix that.
- Most worlds are busier than a likely episode today. At ~15 votes per episode (about 8 voters)
  the floor is always 1, downvotes rarely reach the 2:1 bar, and every constant was at its best
  value or tied with it.

## Known limitations

- **Fake identities:** reporter IDs are free and every person counts once, so someone with many IDs
  has many votes. Each network brings in at most `MaxNewReportersPerNetwork` (5) new IDs a day, so many IDs at once
  need many networks, but IDs never expire, so one network can build them up over weeks. A downvote disputes only
  one scene, and the floor and the 2:1 downvote bar slow the rest down. In the
  busiest troll-heavy world, about a third of a viewing can be wrongly filtered.
- **One ID can still cover long stretches:** the length cap is per report, and separate reports (a hundredth of a
  second apart) don't merge, so one ID's `MaxOwnReports` reports can cover over 8 hours of a lightly watched title,
  where the floor is one person. Left until real data shows it used: a per-person limit would need the harness.
- **One person can upgrade a scene's severity:** ten people report Severity 2 and one reports 3.
  In a quiet episode the Severity 3 report stands alone in its layer, so viewers with a stricter
  setting for Severity 3 get that action. This errs towards filtering.
- **Pieces from different people shrink:** 100–120 and 120–140 from two people give 106–132.
- **"Yes" copies the shown timing:** many "Yes" answers on a segment outvote a later correction.
  This is accepted, because "Yes" is only offered to viewers who saw the scene and accepted its
  bounds.
- **Genuine scenes longer than 10 minutes** are filtered only for their first 10 minutes, unless
  someone reports the rest separately with a gap.
- **Shows without real episode titles don't share across sites:** each site shares only with
  itself. Reading episode titles on every site that shows them widens sharing.
- **Same-named works share:** a remake with the same title and kind (_The Little Mermaid_, 1989 and 2023) pools with the original.
- **Unlabelled cuts:** different cuts listed under the same title (a regional edit, an unmarked
  extended version, the same episode cut differently on two sites) share; the offsets are
  unmeasured. Labelled ones ("… Extended Edition") don't.
- **Listed differently, not shared:** a site that names or numbers a show differently (Netflix's
  Steel Ball Run S1 vs another site's S6, a localized title) keeps its own reports. A miss, never a
  wrong episode.
