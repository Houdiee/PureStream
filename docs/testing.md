# Testing

How PureStream is tested: where each test lives, every test command, the live tests on each site, what's checked by
hand, and driving the dev Chrome. Read the root `AGENTS.md` and `docs/extension.md` first; each site's own recipes are
in `docs/sites.md`.

Paths in this doc are relative to `extension/` (`tests/…`, `src/…`) unless they start at the root.

## Where each test lives

Each behaviour is tested in the cheapest layer where it can actually go wrong.

| Layer           | Where                                    | What it checks                                                                                                                                                                                                                                                                                                                                                                                      | When                                                                             |
| --------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Unit            | `extension/tests/` (mirroring `src/`)    | the rules: what's filtered and when, the content time, which episode, what's shared; each adapter's reading and time maths; the requests the API expects (examples its own test checks too)                                                                                                                                                                                                         | every change (`pnpm run check`)                                                  |
| Simulated page  | `extension/tests/page/`                  | what PureStream does the same on every site: PureStream started as on a real page (`startContent`), with only the site, its player (in jsdom) and the API's answer faked: the actions and their toasts, the ad pause, Alt+M, Alt+R and Esc, the report panel and the editor, what's shared (the after-scene question, the skip question, For Everyone or Just me), the share link, the next episode | every change (`pnpm run check`)                                                  |
| API             | `api/` (`go test`)                       | the report algorithm, listings, saving; the HTTP API end to end on a throwaway database                                                                                                                                                                                                                                                                                                             | every API change                                                                 |
| Live, health    | `tests/live/`, `pnpm run test:health`    | per site: its markup still reads (the video, what's playing, the ad sign, the clock, the movie)                                                                                                                                                                                                                                                                                                     | often: what breaks most                                                          |
| Live, extensive | `tests/live/`, `pnpm run test:extensive` | per site, what its player decides: seeks, skips (the site's own rewind too), its mute beside ours, its keys against ours, ads and breaks, the next episode, closing                                                                                                                                                                                                                                 | when a site's adapter changes, or the health check or a report says the site did |
| By hand         | the driver, below                        | what can't be scripted (_By hand_)                                                                                                                                                                                                                                                                                                                                                                  | a new site, a failure to diagnose                                                |

A behaviour goes live only when the site decides it. A test there that checks PureStream's own code
belongs on the simulated page.

**A live test fails only when PureStream does on that site.** It reaches PureStream only through the probe
(`src/dev/probe.ts`, typed and checked by `pnpm run check` with the live tests themselves, so a change that would break a live test fails the
check first), never through its wording or its logs: those are checked on the simulated page, in the same
change that edits them. What's left to go stale is the test's own data in `tests/live/sites.ts`, which shows as
untested, not failed (_When a live test fails_).

## Commands

In `extension/` unless marked.

| Command                                                                                 | Does                                                                                                                                                                                                                                                                    | Needs                                                                   | Takes                            |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------- |
| `pnpm test`                                                                             | Vitest: the unit tests and the simulated page                                                                                                                                                                                                                           | nothing                                                                 | seconds                          |
| `pnpm run check`                                                                        | types and unused code (the live tests too), Vitest, Prettier over the extension and the docs                                                                                                                                                                            | nothing                                                                 | ~30 s                            |
| `go build ./... && go vet ./... && go test ./...` (`api/`)                              | the API's checks and tests; the end-to-end test only with `PURESTREAM_TEST_DATABASE_URL` set: a Postgres on this machine (any other host fails the test, so it never runs on production) where it may create databases (the dev one works), making and dropping its own | Postgres for the end-to-end test                                        | ~10 s                            |
| `PURESTREAM_SIM=1 go test -run TestTuning -v -timeout 2h ./internal/segments/` (`api/`) | re-tunes the algorithm's constants (`-run TestTradeoff` for the trade-off table, ~3 min; `-run TestSkipQuestion` for what the skip question changes, ~15 s)                                                                                                             | nothing                                                                 | ~15 min                          |
| `pnpm run test:health`                                                                  | the live health check, every site or `--site <name>`                                                                                                                                                                                                                    | the dev Chrome and dev build, the sites signed in, the window on screen | 2–4 min a site                   |
| `pnpm run test:extensive`                                                               | the health check, then the extensive tests; `--only <ids>` for some                                                                                                                                                                                                     | the same                                                                | 15–25 min a site, most of it ads |
| `pnpm run live <command>`                                                               | the driver (_Driving the dev Chrome_)                                                                                                                                                                                                                                   | the dev Chrome                                                          | seconds                          |

Live runs take minutes on real accounts: run them when a change touches a site, not on every change.

## The live tests

```sh
pnpm run test:health                          # the health check on every site in tests/live/sites.ts
pnpm run test:extensive                       # the health check, then the extensive tests
pnpm run test:health --site primevideo     # one site (or a comma list)
pnpm run test:extensive --only skip,next   # some tests (by id)
```

They need the dev Chrome (`pnpm run chrome`) with the dev build loaded (`pnpm run dev`) and each site
signed in, on your own subscriptions (a plan with ads for the ad tests); not the API, whose answers about scenes the runner gives itself. They check these first
and say what's missing, open a site tab if there's none, and run on the default settings, putting the
viewer's back after: on Ctrl+C too, and a run cut short otherwise (Chrome closed) leaves them in
`.browser-data/live-tests-saved-config.json` for the next run to put back. A call Chrome never answers fails after
10 minutes. Nothing is saved or shared, and nothing is left playing. Each site's tests are printed
as they finish under its name, each with its mark and how long it took, ending in the site's totals (and
all sites' when there are several).

- **How:** `tests/live/run.ts` runs the tests in `tests/live/tests.ts` on each site, through `tests/live/harness.ts`: the
  site's tab in the dev Chrome (`tests/live/cdp.ts`), what its own adapter sees and PureStream's seeks, through a
  probe compiled into dev builds only (`src/dev/probe.ts`, started behind `import.meta.env.DEV`), and
  PureStream's settings. The probe also gives the overlay's state: the open panel, the report panel's Start,
  the toasts, and whether every toast and the panel is the topmost thing at its middle. Each test is written once and sets itself up; each site runs the
  ones that apply to it (its ads, its clock, the controls it has). Page
  code is written as functions, sent with their arguments (`call`). The files are TypeScript, run by Node as
  they are (it strips the types, Node 24 on), and type-checked by `pnpm run check` with the probe they read. The extensive tests wait 5 s between
  tests: Prime Video stalled on seeks in quick bursts.
- **The scenes:** PureStream's requests for an episode's scenes are answered inside its own background
  worker (`serveScenes` in `tests/live/cdp.ts`, the DevTools `Fetch` domain), never reaching the API: the
  test episode's scene, and two either side of its first ad break, as other people's, only to the exact
  request that episode should make (`listingParams`), and none to anything else. "A scene skipped" fails when
  that request never came, with the one that did. Nothing is in the database, so a new test episode needs
  only its entry.
- **A site** is an entry in `tests/live/sites.ts`: a test episode (its length, what it must read as, and for the
  extensive tests a seek target, a scene to skip, its ad `breaks` where they're fixed in the content or
  `adAt` where a seek gets one, and the next episode), a movie, and the controls the tests use: its own
  back, forward and mute (`controls`: a key pressed with the player focused, or an element to click), the
  one that closes its player, and where a site needs them, the one that starts its movie (`movie.play`)
  and the one that plays a paused video (`resume`). A test that needs one the site lacks is untested.
- **The test episode first:** before a site's tests, the page's own video (not the adapter's view of it,
  so an adapter bug can't hide here) must appear and play, an ad included. If it doesn't, the site prints
  one line and all its tests are untested: the episode left the site, a free premiere ended, or the account
  was signed out.
- **Outcomes:** ✓ passed. ✗ failed, with what the video was doing (playing, paused, seeking, an ad, and
  ", waiting for data" when it had too little to play): the site's page or player changed under its
  adapter, or PureStream misbehaved. – doesn't apply to the site, with why. ○ **Untested:** the test couldn't be
  carried out this run (the site didn't load, no ad came, the site didn't move on to the next episode, the
  site lacks a control), so it's neither a pass nor a failure: run it again with `--only`, or check it by hand. A failure is also untested when the window drew no frames (covered or
  minimized: sites wait for them) or the video was gone; a video stuck seeking stays a failure. An extensive
  test is untested at once when Video found, What's playing (episode) or the clock didn't pass first, since
  it acts on that episode. Nothing is retried, so a failure is
  what happened. A panel a failed test left open is closed before the next. The run exits with 1 on any
  failure. On a terminal the test running shows dimmed until its result replaces it, in colour (not with
  `NO_COLOR` or when piped).

| Test (id)                                  | Kind      | Checks                                                                                                                                                                                                          |
| ------------------------------------------ | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Video found (`video`)                      | health    | `getVideoElement` finds the player's video, and the session follows it                                                                                                                                          |
| No ad sign during the episode (`noAd`)     | health    | sites whose ads are seen: the ad sign clears while the episode plays (one that matched all the time would pause filtering)                                                                                      |
| What's playing (episode) (`listing`)       | health    | `getListing` reads exactly the test episode: kind, title, season, episode, episode title                                                                                                                        |
| Content clock and length (`clock`)         | health    | the content's length is the episode's; an `onScreen` clock shows the content time, any other moves with playback                                                                                                |
| Seek (`seek`)                              | extensive | a seek through PureStream lands at its target in content time, forward and then back                                                                                                                            |
| A scene skipped (`skip`)                   | extensive | the test scene is skipped from its start, to the second (the last time sampled before the jump); no time inside it is ever seen                                                                                 |
| Muted through the scene only (`mute`)      | extensive | Nothing + mute on the site's player: muted through the scene only; the viewer's own mute (the site's control) kept after it                                                                                     |
| Rewind into a skipped scene (`rewind`)     | extensive | the site's own back into the scene just skipped: sampled every ~16 ms, no frame of it drawn (black while seeking), then skipped again                                                                           |
| The scene manager's keys (`keys`)          | extensive | Alt+M opens and closes it on the site; with a toast up, both are on top of the player (windowed); with the player focused, Esc closes it and not the player                                                     |
| Alt+R after the site's own seek (`report`) | extensive | the report panel's Start is the content time at the press right after the site's forward, playing and paused                                                                                                    |
| An ad, and the time after (`ads`)          | extensive | played into the first fixed break (or a seek to `adAt`): no content time during it, Alt+R ignored; known again within 3 s, and the scene after it skipped from its start (so the time after the break is right) |
| Back over a played break (`overBreak`)     | extensive | back over that break: both its scenes skipped from their starts                                                                                                                                                 |
| Next episode (`next`)                      | extensive | the site moves on by itself: from when the page shows the next episode, the old session is gone within 1.5 s, and the new video reads as the next episode                                                       |
| What's playing (movie) (`movie`)           | health    | the test movie reads as a movie, with its title                                                                                                                                                                 |
| Player closed (`closed`)                   | extensive | the player's own close control ends the session (untested on Netflix until its back button is confirmed live, and on Paramount+, where every way out loads a new page)                                          |

### When a live test fails

| What it says                                                  | Means                                                          | Do                                               |
| ------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------ |
| a health test fails                                           | the site changed and the adapter misreads it                   | fix the adapter: a real bug                      |
| an extensive test fails, the video playing, paused or seeking | the site's player behaves differently now                      | fix the adapter: a real bug                      |
| a failure ending ", waiting for data"                         | most likely the network                                        | run it again with `--only`                       |
| the test episode didn't load or didn't play (one line a site) | the test's data went stale                                     | a new test episode in `tests/live/sites.ts`      |
| What's playing reads another title                            | the site renamed it, or the adapter misreads it                | look at the page: only a person can tell         |
| untested, a control isn't on the page                         | the site changed a button only the tests use                   | its selector in `tests/live/sites.ts`            |
| the page has an older build than these tests                  | Chrome kept the old content script after WXT rebuilt it (live) | `pnpm run live reload-extension`, then run again |

## By hand

What no test covers, checked when a site is new or its player changed: with the driver below, or by watching and
reading "Copy logs":

| Check                                                                            | Passes when                                                                                 |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Another episode from the site's own menu                                         | never the previous episode's listing, even for a moment                                     |
| The site's own seek bar past an unplayed break                                   | the site plays it first; the scene where it lands is filtered at once                       |
| `onScreen` clock (Prime Video): the start, after each ad, after the site's seeks | a "clock read" within about a second of playing; the controls flash only if they weren't up |
| `onScreen`: our own seeks (a skip, "Watch it", Preview, the editor)              | no "content time unknown" line                                                              |
| `onScreen`: pause, then seek                                                     | "paused clock glanced" with the new position; Now and Alt+R work                            |
| `onScreen`: the tab hidden over a break, then shown                              | "played unwatched" only when no tick ran for over 2 s; a reading follows                    |
| A new site (`contentClock: none`): its first ad                                  | no toast; "Off: this video has ads" in the popup, nothing filtered                          |
| The scene manager and a toast in the site's fullscreen                           | both over the player, and clickable (no site's fullscreen button works in the dev Chrome)   |
| The Firefox build (`pnpm run dev:firefox`)                                       | the same results (the driver drives Chrome only)                                            |

Scenes for a check by hand come from `scenes`: the test episode's from `tests/live/sites.ts`, or any others.
Facts found go into the site's section of `docs/sites.md`; the root `AGENTS.md` says which sites are checked live.

## Driving the dev Chrome

For a developer (or a coding agent) checking PureStream in the dev Chrome over the DevTools protocol,
with `pnpm run live <command>` (`tests/live/drive.ts`), on their own streaming accounts.

### Rules

- **A plain Chrome, as a viewer's.** The dev Chrome is an ordinary Chrome (`pnpm run chrome`), not one
  opened by WXT's launcher or Playwright, which change how Chrome runs (no background throttling): the
  extension is tested as viewers run it. Clicks and key presses go through Chrome's own input
  (`click`, `key`), as a viewer's would.
- **Read, don't change the site's page.** Read it from an isolated world (`eval`), and use the page's own
  world (`--main`) only for the site's own player API (Netflix's seek). PureStream's own background
  and pages are fine.
- **Only the supported sites** (the extension's matches) and PureStream's own pages. A script or coding agent
  driving the dev Chrome never signs in or out, changes account settings or clicks ads: the accounts are a person's.
- **Your settings:** save them before changing any (`ext 'chrome.storage.sync.get(null)'`) and put
  them back after. The defaults have no `config` key at all.
- **Reports are real data.** A shared report goes to your API under your reporter ID: test saving with
  "Just me" (kept in the browser), or remove what was saved afterwards.

### Setup

What it assumes: `pnpm run chrome` and `website/store/render.sh` run `google-chrome`, as on Linux; elsewhere run your
Chrome with the same flags (in `extension/package.json`). The test titles in `tests/live/sites.ts`, with their times
and breaks, come from one region's catalogue: replace an entry your region lacks, and its times with your own.

1. **The API** on 8080 (`curl -s localhost:8080/health`), only for saving For Everyone: the live tests and
   `scenes` serve scenes themselves.
2. **The dev build:** `pnpm run dev` in `extension/`, left running. It serves on port 3000, writes
   `.output/chrome-mv3` and reloads the extension on every change. Started from a script, give it an input that
   stays open (`sleep infinity | pnpm run dev`): WXT exits when its input closes.
3. **The dev Chrome:** `pnpm run chrome`: a plain Chrome on the profile
   `.browser-data/chrome` (logins kept), with DevTools on localhost:9222. PureStream is loaded there
   unpacked from `.output/chrome-mv3`, once (chrome://extensions, Developer mode, Load unpacked).
4. **Check** (in `extension/`):
   - `pnpm run live version`: the Chrome version, and that the site's tab is reachable.
   - `pnpm run live ext 'chrome.runtime.getManifest().commands'`: has `wxt:reload-extension`
     (the dev build is loaded).
   - `pnpm run live ext 'chrome.scripting.getRegisteredContentScripts().then((s) => s.map((c) => c.id))'`:
     `wxt:content-scripts/content.js`.
   - `pnpm run live frames`: dozens of frames in 2 s. Zero means the window is covered.
5. **Signed in:** sign in to each site in the dev Chrome. A site showing "Sign In" or "Join" instead of play
   buttons isn't signed in.
6. **After an extension reload** (a change to background code, or `reload-extension`), reload the
   site's tab (`goto` its URL): the old content script is orphaned.

### The driver: `pnpm run live` (`tests/live/drive.ts`)

`pnpm run live <command>` in `extension/`; `--page <url-part>` picks the tab when several sites are
open.

| Command                                                                          | Does                                                                                                                                                                       |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`, `pages`, `frames`                                                     | the browser version; the open tabs; the tab's animation frames in 2 s                                                                                                      |
| `eval <js> [--main]`                                                             | evaluates in the site's tab: an isolated world, or with `--main` the page's own (its player API)                                                                           |
| `record <seconds> <file> <js> [--main] [--hover]`                                | evaluates once a second into JSON lines; `--hover` moves the mouse every 3 s (keeps controls up)                                                                           |
| `goto <url>`, `shot <file.png>`                                                  | navigates the site's tab; a screenshot (the video shows, DRM doesn't blank it)                                                                                             |
| `key <combo>`, `move <x> <y>`, `click <x> <y>`, `click-el <css>`                 | real input: `Space`, `ArrowRight`, `Escape`, `Alt+R`, `Alt+M`, `1`…; clicks by position or element                                                                         |
| `logs [--since <min>] [--grep <text>]`                                           | PureStream's stored logs, as "Copy logs" gives them (cleared on every build)                                                                                               |
| `ext <js>`                                                                       | evaluates in PureStream's background (`chrome.*`: storage, tabs, scripting)                                                                                                |
| `api-down <seconds>`                                                             | PureStream's requests to the API fail for that long, as if it were down (the API keeps running): for Retry                                                                 |
| `scenes <seconds> <json>`                                                        | PureStream's requests for scenes, whatever is playing, get `[[start, end, severity], …]` as other people's for that long, in place of the API (then reload the site's tab) |
| `cover <seconds>`                                                                | a full-screen blank window over the dev one for that long: the page draws no frames yet reports itself visible                                                             |
| `reload-extension`, `tab new <url>`, `tab activate <url-part>`, `tab close <id>` | reloads PureStream; opens, brings to the front or closes a tab                                                                                                             |

Each site's player API, controls and quirks for driving it: `docs/sites.md`, _Each site_.

The overlay is in an open shadow root: `document.querySelector("purestream-ui").shadowRoot`. The
scene manager's playhead (`span` with `rounded-full bg-white shadow`, its `left` a share of the
timeline) shows PureStream's own content time, for comparing with the site's.

### Learned live

- **WXT's launcher** loads the extension over a debugging pipe and adds test-only flags (no
  background throttling), so timing differs from a viewer's Chrome. Hence the plain Chrome.
- **A covered window draws no frames** (0 in `frames`) while it reports itself `visible`; a hidden tab
  neither. Filtering ticks on a timer then (a hidden tab's once a second), but frame-timed checks
  (a reading's precision) need the window uncovered.
- **Tabbed out:** fine while the Chrome window stays on screen; not if it's covered or minimized.
- **The logs lag:** a line can reach `logs` seconds after it happened. Wait a little before deciding
  something didn't happen.
- **Covering the window:** only a full-screen window is sure to cover it (`cover`); a smaller one is
  placed where the window manager likes and leaves the frames running.
- **WXT's dev server can stall:** a change that comes in during a rebuild can leave it rebuilding
  nothing. Before a live test, find the change in `.output/chrome-mv3/content-scripts/content.js`
  (by its code; comments are stripped); if it isn't there, restart the dev server and
  `reload-extension`.
- **Screenshots can be scaled** (the display's scale factor): click by element or by `getBoundingClientRect()`, never by a screenshot's pixels.
- **A scene's skip toast shows once** per video (`announce` in `decide.ts`): test "Watch it" on a scene
  not skipped yet.
