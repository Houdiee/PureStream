# Extension

How the browser extension's code works: where it runs, how a tab goes from a video to filtered scenes, and how it
stores and sends what it needs. Read the root [`AGENTS.md`](../AGENTS.md) first. The sites are in
[`docs/sites.md`](sites.md), everything the viewer sees in [`docs/ui.md`](ui.md), and every command in `AGENTS.md`
(_Setup and checks_) and [`docs/testing.md`](testing.md).

Paths are relative to `extension/` unless they start at the root.

## Overview

WXT 0.21 (Chromium MV3 and Firefox MV2 builds), React 19, Tailwind 4, TypeScript 7, Base UI (toasts, tooltips, the
dropdown), `neverthrow`, `@wxt-dev/storage`, Vitest with jsdom. API calls use plain `fetch`.

| Context                                                          | Entry                                                                           | Does                                                                                                                       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Content script**, one per supported tab                        | `entrypoints/content/index.ts`, `start.ts`                                      | the watch session (find the video, read the listing, filter) and the overlay UI                                            |
| **Background** (service worker on Chrome, event page on Firefox) | `entrypoints/background/index.ts`                                               | every API call, MAIN-world scripts in the sender's tab, persisting logs, deleting the viewer's data                        |
| **Popup**                                                        | `entrypoints/popup/main.tsx` → `ui/popup/Popup.tsx`                             | status, severity actions, the Settings view (switches, copy logs, bug link, version), "Manage scenes" and "Report a scene" |
| **Theme page** (Chromium, an offscreen document)                 | `entrypoints/theme/main.ts`                                                     | reports the browser's light or dark theme, for the toolbar icon                                                            |
| **MAIN world** (injected into the page)                          | scripts exported from `platforms/*.ts`, registered in `platforms/main-world.ts` | the page's own player APIs, and events that pass the page's realm checks                                                   |

**The manifest** (`wxt.config.ts`, a function of `{ browser, mode }` for per-browser keys and the API):

- `homepage_url` (`SITE_URLS.release`); `storage` and `scripting` permissions, and on Chromium `offscreen` (_The toolbar
  icon_).
- Host permissions: the build's API (`API_URLS`, by mode) and `PLATFORM_MATCHES` (`*://*.<name>.com/*` per site, or its
  adapter's `domain`), also the content script's matches.
- Firefox: `browser_specific_settings.gecko.id = "purestream@purestream.ext"` (needed for `storage.sync` and a stable
  identity); `data_collection_permissions` (`browsingActivity`, `websiteContent`: the title playing and the scenes
  shared; addons.mozilla.org won't sign a new extension without it); `strict_min_version: "140.0"`, the first Firefox
  that asks that consent itself.

## Layout

Folders are by job. Top-level files are shared by at least two folders; nothing imports from `entrypoints/`, which only
wires modules together.

```
src/
  model.ts             the shared types: Severity, SEVERITY_LABELS, Listing, PLATFORM_NAMES, PlatformName, ViewingContext, Range (+ overlapsSameSeverity, overlapsInTime, sameRange, roundRange, toRange), OwnReports, MAX_REPORT_SECONDS; episodeLabel ("S4 E1"), plural, normalizeTitle (titles as the API compares them)
  config.ts            Config (enabled, severities, promptsEnabled, skipPromptsEnabled, communityReportsEnabled), storage access, the live config store
  messaging.ts         message constants and unions, toBackground (an API call), toMainWorld (a page script), toReply
  io.ts                every shared call that can fail, wrapped once: request, readJson, sendMessage, sendTabMessage, getItem, setItem, removeItem, parseJson, writeClipboard
  store.ts             createStore / useStore: a value replaced (never changed), with subscribers
  toast.ts             the toast API (toast.info, question, become, update, close…), durations
  error.ts             error messages by tag (toMessage), showError (adds Retry when it may work)
  logger.ts            createLogger; logs persisted by the background; getLogsText for "Copy logs" (PureStream's version first)
  time.ts              hundredths, formatClock ("0:31", rounded down or to the nearest), formatLength ("30 s")
  urls.ts              API_URLS and SITE_URLS, each dev and release, for the manifest too (wxt.config.ts runs in Node, with no dev flag)
  url.ts               API_URL, SITE_URL and DONATE_URL, picked by build: this machine in dev builds, the deployed ones in release

  api/                 client.ts (fetch to the API with the reporter ID and the extension's version, FetchError), listings.ts (apiHandlers: GET_SEGMENTS, PUT_REPORTS), reporter-id.ts
  background/          the background's own: theme-icon.ts (the toolbar icon by the browser's theme on Chromium: watchTheme, showThemeIcon: _The toolbar icon_), delete-data.ts (_Deleting the viewer's data_)
  platforms/           platform.ts (the Platform interface, readListing and helpers, PlatformErr), one adapter per site, index.ts (PLATFORMS, getPlatform), main-world.ts
  session/             session.ts (state + teardown), video-monitor.ts (polling), controller.ts (what a read means, activating), listing-rules.ts (pure rules), tab-messages.ts (the popup's requests), donation.ts (the occasional donation ask: counts titles watched, asks every TITLES_PER_ASK)
  scenes/              scene-store.ts (the episode's scenes: holds them, saves what changed), scene-rules.ts (its pure rules: what applies, the rows, every edit), segment.ts (Segment, origin), personal-reports.ts (browser storage)
  playback/            filtering.ts (the frame loop), decide.ts (its pure decisions), content-time.ts (the content's time for everything, ads), clock-rules.ts (its pure clock rules), scene-toasts.ts (per-scene toasts, the question, the skip question), skip-question.ts (the viewer's jumps, joined), actions.ts (Skip/Blur/Blackout/Nothing, BLUR_VH)
  share/               link.ts (a share link: SHARE_URL, encodeShare, decodeShare with every field validated, appliesTo, describeContext)
  ui/overlay/          mount-ui.tsx (shadow root), Overlay.tsx (root), panels.ts (the open panel), SceneManager, SceneEditor (+ editor-rules.ts, usePreview.ts), SeverityPicker (the editor's), AddFromLink (a pasted share link), ReportPanel, TimeStepper, Toast, PanelBoundary, shortcuts.ts, useContentTime, useEscapeToDismiss
  ui/popup/            Popup.tsx, FilterSettings, Dropdown, useConfig (+ setters), useTabStatus
  ui/shared/           theme.ts, font.ts (Inter, registered with the page), icons.tsx, Switch, Kbd (REPORT_KEY, MANAGER_KEY), TooltipButton, portal.ts
  assets/style.css     Tailwind, the font, the fluid size unit, focus outline, keyframes
  dev/                 probe.ts (dev builds only: what the live tests read and the seeks they ask for)
tests/                 mirroring src/, with the simulated page (page/) and the live tests (live/): docs/testing.md
```

The live tests reach PureStream only through `src/dev/probe.ts`, which the content script starts behind
`import.meta.env.DEV`, so only dev builds answer them.

## How it works: the pipeline

What happens in a tab, in order.

### 1. Start

`entrypoints/content/index.ts`, `start.ts`.

`getPlatform(location.href)` (stops on an unsupported site), `createSession` and the dev probe. Then `startContent`,
also what the simulated page runs: the popup's message listener (`listenForTabMessages`), the keyboard
(`listenForShortcuts`), `flush` on `pagehide`, the live config (`trackConfig`; `onConfigChange` tells filtering), then
`createSessionController` and `monitorVideo`. When the extension reloads, the orphaned script stops monitoring and
filtering.

### 2. Find the video

`session/video-monitor.ts`.

- **Polls `platform.getVideoElement()`** one tick at a time: every 250 ms until the session is `active`, `failed` or
  `off` (so filtering starts sooner), then every second.
- **The default** picks the largest playing `<video>` with a `currentSrc` among those on screen, else the largest
  paused one there, and none if none is on screen.
  Prime Video keeps another video above the page, out of sight, which was taken for the player's while that was paused,
  and its closed player's video at 0x0, which kept the session going (live).
- **A video is new** when the element or its `src` changes, except a source swapped into the same element exactly as
  long as the last (live: HBO Max on a seek across a break; between the two the element has no source for a few ms,
  and the next check decides).
- **Every new video must last at least 180 s;** a shorter one (a trailer, an ad) ends the session of the one it
  replaced (live: Prime Video's show page plays a trailer once its player closes).
- **Turned off** (the popup's switch, `config.enabled`), no video is followed: the session ends the moment the setting
  changes (filtering, toasts, the panel, the overlay). Turned back on, the video is checked at once (`recheck`), not at
  the next poll.
- **Each tick reads `platform.getListing()`** live and hands it to the controller.
- **`forceHover`** (players that unmount their overlay when not hovered) runs only while the read is `TitleNotFound` and
  the overlay hasn't been seen for this video, at most once a second (it holds the controls up for a second, a
  deliberate limit, as the clock's readings do). After any other read it never hovers again for that video.

### 3. Work out what's playing

`session/controller.ts`, with the pure rules in `session/listing-rules.ts` (tested).

- **A new video** tears the session down, mounts the overlay and waits for a listing.
- **Within one video a show read beats a movie read:** after a show, a movie read counts as `KindConflict`.
- **An unreadable read keeps whatever is going on** (players hide their overlay). If nothing is filtering yet, after
  15 s of playing (paused time doesn't count) a sticky warning shows the read's message + "Nothing is filtered until
  PureStream can tell", closed once it reads.
- **The same listing** (kind, title, season, episode; an episode title that comes and goes doesn't count) keeps its
  session in any phase, so a failed fetch waits for Retry.
- **A paused video activates too,** so Alt+R and the scene manager work before it plays (live: holding off left them
  dead after Prime Video reloaded a paused video).
- **A different listing under the same video** (the next episode) reloads, except after an ad: then only a new video
  starts filtering again.
- **A new video still showing the previous one's listing** (a site whose overlay unmounts, so has `forceHover`) waits:
  the overlay may not have caught up (live: Prime Video showed the previous episode for 2 s after a switch). Once the
  title has gone, the overlay is brought back to read it afresh; any other listing counts at once (`carriedOver`). The
  listing of a video just replaced by one that couldn't be measured yet counts too, for 10 s (Disney+'s length comes
  from its player); not one that went away, so the same title opened again starts at once.
- **"listing read"** is logged whenever the read changes: ask the reporter for it when identity looks wrong.

**Session state** (`session.ts`) is a union by `phase`, replaced with `set()`:

- `idle` → `awaitingListing` → `fetching { listing }` → `active { listing, scenes }`;
- or `failed { listing }` (waits for Retry);
- or `off { listing, reason }`: an ad on a site whose `contentClock` is `none`, a clock that can't be read, or ads the
  selector missed. Nothing is filtered until a new video, whatever is read meanwhile.

`activeScenes()` gives the scene store while filtering. The popup gets `SessionStatus` (`noVideo`, `waiting`, `active`,
`off`) with `describeListing` ("Invincible · S4 E1"). **Every await in the session checks `isStale(attempt)`:** a
teardown bumps the generation.

### 4. Load the scenes

`controller.activate`, `api/`, `scenes/`.

`teardown({ phase: "fetching", listing })`, then `toBackground("GET_SEGMENTS", context)`. A failure shows an error toast
(with Retry when it may work) and sets `failed`. Then the personal reports (`loadPersonalReports`),
`createSceneStore`, `active`, the session-start toast ("Filtering **Title** S1 E2 · 3 scenes" for a show, "Filtering
**Title** · 3 scenes" for a movie, or "Nothing is filtered for … yet"), and `startFiltering`.

**Teardown** (`session.teardown`) flushes pending reports, closes the panel (bound to the old scene store), stops
filtering, closes all toasts, moves to the next state and bumps the generation. It runs on every new video and every
activation; a lost video also unmounts the overlay.

### 5. Filter

`playback/filtering.ts`, `playback/decide.ts`.

A functional core with a shell. `decide.ts` holds the rules as pure functions over one `Pass` (time, cause, applicable
segments, `Tracking`, config), each returning the next `Tracking`: `activeScenes` (the scenes at the time, the one that
applies, their toasts), `endedScenes` (what becomes of an ended scene's toast) and `videoEffect` (mute, and clear,
filter, skip or nothing). `filtering.ts` reads the video, handles timing and applies the results. Tested in
`tests/playback/decide.test.ts`.

Each tick, in order:

1. **The content time** (`content.update()`, `docs/sites.md`, _Content time_), followed every pass, even while
   suspended. Ads are stitched into the stream and shift every later time:
   - **A site whose ads can't be seen** (`ads: undetected`): nothing is filtered unless the stream is as long as the
     content, checked every pass (`off`, "PureStream can't see this site's ads yet, so nothing is filtered in this
     video").
   - **A site whose `contentClock` is `none`:** the first ad turns filtering off for the video (the session goes `off`;
     no toast, by design: the popup says "Off: this video has ads").
   - **A `player` or `onScreen` site:** filtering pauses, with a sticky "Ad playing. Filtering is paused and picks up
     again once the ad ends", closed once the content time is known again.
   - **While the content time isn't known** (not read yet, after an ad or a seek), nothing is filtered.
   - A "duration check" log records the video's and the player's time and length, for bug reports.
2. **Suspended** (the report panel is open, so the viewer can scrub): cleared too.
3. **A pending seek** is polled (even while paused) until the time reads its target (within 1 s) and a seek begun after
   it has landed, or 5 s pass (Netflix's time reads a seek's target at once, and it may first finish a seek of its
   own). A timeout is remembered so the same seek isn't retried from the same spot. A skip that times out shows
   "Couldn't skip. This scene may still play" (once per skip, however often it's retried). An ad, or the site sending
   the video elsewhere (Prime Video plays a break first), leaves the time unknown, and so does Disney+'s player until
   its seek lands: the seek isn't judged, and the scene is decided again once the time is read. A skip stays black
   meanwhile, up to the 5 s.
4. **The same `currentTime` as last tick** stops early.
5. **A rewind** filters again whatever was let through; scenes rewound before their start can be asked about again
   unless answered. The extension's own seeks land as forward passes.
6. **Applicable** (`applicableOf`): the scene store's segments, minus community ones while Community reports is off,
   minus the scene open in the editor, plus the editor's draft. **The highest severity wins** where scenes overlap.
7. **Toasts** (`activeScenes`, `endedScenes`): `docs/ui.md`, _Toasts_.
8. **Apply** (`videoEffect`):
   - Mute when the action is muteable and the severity's `mute` is on. The extension only unmutes what it muted, and
     puts back the volume a player zeroed as it muted (live: Apple TV's).
   - Skip jumps over the whole chain of overlapping Skip segments: forward to its end + 0.05 s, a rewind into it to 5 s
     before it.
   - Blur and Blackout set `video.style.filter` (`blur(3.5vh)`, `brightness(0)`).
   - **A seek not ours is decided as it starts** (on `seeking`, when the time there is known at once): one into a scene
     to skip is sent on before it lands, aborting the first seek, so no frame of the scene shows. Until its time comes,
     it's checked every frame, even while the player holds the video still to buffer (`ticking`; live: Netflix's was
     decided only once playback resumed, 0.4 s later).
   - **A skip keeps the picture black until it lands:** a player shows the frame it's on while it seeks, and Netflix
     runs one seek at a time, so the frame its own lands on shows black.
9. **A thrown error** shows a sticky "Filtering stopped working for this video. Refresh the page to restart it" and ends
   the loop.

Invariants:

- **At most one tick is ever pending:** its frame, and a timer (250 ms) standing in for it, whichever comes first
  (`seeked` cancels it before its own pass). A page that draws no frames, a covered window or a hidden tab, still runs
  timers (a hidden tab's once a second), so filtering, muting above all, goes on (live: a covered window drew no frames
  at all while it reported itself visible).
- **Changes apply at once, even while paused:** a scene change, a settings change, the draft, the exempt scene or
  suspension runs one immediate pass (`refresh`).
- **Scenes are tracked by key** (`Tracking`: `letThrough`, `asked`, `answered`, `wasActive`; the scene toasts), never by
  object, so a recompute that hands over a new object keeps what's known.
- **Each pass records why it runs** (`cause`): `playback`, `seek` or `change`. `playback` and `seek` announce the scene
  they're in; only `playback` asks about one that ended; a `change` applies filters quietly (a scene just reported at
  the time isn't announced). The pass in which the content time becomes known (a reading, an ad over) is a `seek`, run
  inside the tick that learned it (live: as a `change` it hid a skip's toast, and a nested pass left two frame loops).
- **In Picture-in-Picture, Blur and Blackout skip instead** (`asShown`): they're filters on the video, which its window
  doesn't draw. Decided again as the video goes in or out. Chromium only: Firefox's own Picture-in-Picture can't be
  seen from the page, so there a blurred scene shows unfiltered in its window.
- **The blur is a share of the window height** (`BLUR_VH = 3.5`), since every player fills the window. A Gaussian blur
  leaves detail of size d at exp(−π²σ²/2d²) of its contrast, so hiding it (under 10%) needs σ ≥ 0.68 d. Explicit detail
  in a waist-up shot needs 3.2vh; 3.5vh leaves it 6% while person-sized shapes keep 86%. Close-ups would need 7vh or
  more: that's Blackout's job.

### 6. Edit

The scene manager, the scene editor and the report panel: `docs/ui.md`.

### 7. Save

`scenes/scene-store.ts`.

- **Shared changes** go out with `PUT_REPORTS` (all the viewer's shared reports for the listing) one second after the
  last change, at once on `flush()` (submit, teardown, `pagehide`).
- **Each save is sent at once,** and the background runs one episode's requests in turn (`api/listings.ts`, by site,
  title, season and episode, whatever its episode title), so a save sent as the page closes still goes out, and
  fetching waits for a save on its way.
- **A failed save** shows an error toast with Retry and stays pending; `flush()` resolves to whether everything was
  saved.
- **Personal changes** go to browser storage on every change.

## The scene store

`scenes/scene-store.ts`, with its rules in `scene-rules.ts`: the one place that decides what applies to this viewer (the
algorithm itself runs on the API).
`createSceneStore(context, community, own, personalReports)`; everything else calls it `scenes`.

**The rules are pure functions** over a `SceneState` (community segments, shared and personal votes, switched-off
scenes, severity overrides, scenes deleted this session, the next key). Each edit is `(state, …) → { state, changed }`
and never changes the state it's given. The store holds the current state, applies edits, publishes `segments()` and
saves what changed.

- **What applies (`segments()`):**
  - Own upvotes (shared and personal) apply as they are, replacing a same-severity community segment they overlap, for
    this viewer only, so a correction can shrink a scene as well as widen it.
  - A downvote hides the community segment it overlaps; a personal downvote also hides the viewer's shared report.
  - Switched-off scenes don't apply but stay listed.
  - Severity overrides apply a scene at the viewer's severity, under the same key.
  - Ranges that only touch don't overlap (as on the API).
- **Edits:**
  - `upvote(range, { replaces, personal })`: Save, Submit, "Yes". Replaces an own scene of the same kind; downvotes a
    community segment it no longer covers (another severity, or moved away); a shared report fixed "Just me" is
    downvoted personally; sharing a personal fix shares what it corrected; a shared upvote drops the viewer's own
    overlapping downvotes (as `Normalize` does); a report of a scene clears the viewer's override of it.
  - `downvote(range)`: "No", Flag as wrong.
  - An edit that would take the viewer's shared reports past `MAX_OWN_REPORTS` (the API's limit) isn't made: a warning
    says why, and `upvote` / `downvote` return false, so the question, the skip question and the editor thank no one.
  - `overrideSeverity(key, severity | null)`; `makePersonal(key)` (a shared report becomes personal, with its
    downvotes); `setFiltered(key, on)` (the switch; on also withdraws the viewer's flag, keeping a downvote that covered
    another scene); `remove` / `undoRemove`; `revert(key)` (a fix and its downvotes go; the original applies again).
- **`rows()`** (`SceneRow`, the scene manager's rows), in time order, a corrected scene shown only through its
  correction. A union by `origin`: `"community"` (`off`: `"switched"` or `"flagged"`), or the viewer's `"shared"` /
  `"personal"` (`off`: `"switched"`) with a `change`: `"reported"` (nobody else has it), `"confirmed"` (same bounds
  within a second) or `"fixed"` (with the `original` it corrected). `overriddenFrom` is the reported severity under an
  override.
- **A share link's set** (`addLink`): the link's scenes become the "Just me" upvotes, and `link` keeps what the viewer
  had before the first link. While it's set, community segments are kept but don't count (`communityOf`), so the title
  stays as the sharer left it. `removeLink` puts back what was kept; `restorePersonal` is its Undo. `shareable(config)`
  is what a link carries: `segments()` as the viewer filters them (community ones only while Community reports is on).
- **Own reports are cut to `MAX_REPORT_SECONDS`,** as on the API. Tested in `tests/scenes/`.

## Messaging

`messaging.ts`. Every message is typed.

- **`TabMessage`** is popup → tab: `OPEN_REPORT_PANEL`, `OPEN_SCENE_MANAGER`, `GET_STATUS` → `SessionStatus`; and
  background → tab, `FORGET_SCENES` (_Deleting the viewer's data_).
- **`RuntimeMessage`** is everything sent with `runtime.sendMessage`, which the background **and an open popup** both
  hear: API calls and MAIN-world scripts (one message type per registry entry, so a type always carries its own
  argument), `LOG_ENTRIES`, `STATUS_CHANGED` (tab → popup, `{ status }`), `THEME_CHANGED` (the theme page →
  background) and `DELETE_MY_DATA` (popup → background).
- **The content side** calls `toBackground("GET_SEGMENTS", context)` or `toMainWorld(TYPE, ...args)`, both typed from
  their registries (`apiHandlers` in `api/listings.ts`, `mainWorldScripts`); the reply comes back as a `Result`.
- **The background router** checks MAIN-world scripts (run in the sender's tab), then `LOG_ENTRIES`,
  `THEME_CHANGED` and `DELETE_MY_DATA`, then API handlers, and answers `{ ok, value } | { ok: false, error }` (`toReply`), never a rejection.
  A listener that isn't meant to answer returns `undefined`.
- **Replies go through `sendResponse`** (`replying`): only Firefox and recent Chromium take a promise returned from the
  listener.

## Storage and config

| Key                                                                                                                             | Written by          | Holds                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sync:config`                                                                                                                   | the popup           | `Config`: `enabled`, `severities` (per severity `{ action, mute }`), `promptsEnabled` (the question), `skipPromptsEnabled` (the skip question; missing, it follows `promptsEnabled`, the one switch for both in 1.0.0), `communityReportsEnabled`. Defaults: on, Skip everything, no mute, both questions on, community on |
| `sync:reporterId`                                                                                                               | the background      | the anonymous reporter UUID (a secret: never display it); sync carries it between a user's browsers; a browser without sync makes a new one, and the viewer loses their shared reports                                                                                                                                     |
| `local:debugLogs`                                                                                                               | the background only | the last 2000 log entries, cleared on every install, update or reload (in dev, every rebuild)                                                                                                                                                                                                                              |
| `local:personalReports:show:<platform>:<title>:<season>:<episode>` / `…:movie:<title>`, the title normalized (`normalizeTitle`) | the content script  | `PersonalReports` `{ upvotes, downvotes, off, overrides, link }`; removed when empty (a link's set is kept); a show stays on its site                                                                                                                                                                                      |
| `local:donation`                                                                                                                | the content script  | the donation ask's count (`docs/ui.md`, _Donations_)                                                                                                                                                                                                                                                                       |

- **Config** is read with `loadConfig` (each missing field and severity gets its default; unreadable storage gives the
  defaults, which filter the most) and written with `saveConfig`.
- **The live config:** one store per context, loaded once. In a tab `trackConfig` also watches it; code reads
  `currentConfig()` when it needs it and never keeps it (filtering reads it every pass, so settings apply mid-video);
  components use `useLiveConfig`. The popup changes it with `updateConfig`: shown at once, then saved, and the tab's
  watcher picks it up.

### Storage and updates

An update must still read what older versions stored. Reading merges over defaults (`loadConfig`,
`loadPersonalReports`), so **adding a field needs nothing**. Renaming, re-meaning or re-keying does:

- **A field renamed:** read the new name, falling back to the old (`new ?? old ?? default`), and write the new. For synced
  data (`sync:config`, `sync:reporterId`) write both names until no older version is installed: a user's other browsers
  may run an older version for days.
- **"Just me" sets re-keyed** (title reading or normalising changed, so every key built from a title moved): look up the
  new key, falling back to the old one, and save under the new. Without it, viewers silently lose their "Just me"
  scenes.
- **A change that needs everything converted at once** gets a conversion step, run by the background on update. Every
  install so far is on the first format (1.0.0 recorded `local:storageVersion` as 1; none recorded means the same).

Share links are never migrated: `v: 1` stays readable forever, and a new format is `v: 2` beside it.

### Deleting the viewer's data

"Delete my data" (the popup's Settings, `docs/ui.md`) sends `DELETE_MY_DATA` to the background
(`background/delete-data.ts`, with the request in `api/listings.ts`, `deleteMyData`). The deleted reports must never come
back under the new ID, so, in order:

1. **The requests already on their way answer;** any asked from now on wait.
2. **`DELETE /reports`** removes every report the ID made (`docs/api.md`). If it fails nothing else happens, and the
   held requests go on as before.
3. **Every streaming tab drops its scenes unsaved** (`FORGET_SCENES`): the scene store's `discard` saves nothing
   more, shared or personal, and the session starts afresh, fetching its scenes again once the held requests go.
4. **The browser's storage is cleared,** local and sync (settings, "Just me" scenes, logs, the donation count, the
   reporter ID), and the ID is forgotten (`forgetReporterId`), so the next request makes a new one.
5. **The held requests go on,** except saves asked before the deletion finished: those are dropped.

Tested in `tests/api/listings.test.ts`, `tests/api/reporter-id.test.ts` and `tests/page/delete-data.test.tsx`.

## The toolbar icon

`background/theme-icon.ts`. The black mark on a light theme, the white on a dark one.

- **Firefox** does it from the manifest (`browser_action.theme_icons`; its `light` is the icon for a dark theme).
- **Chromium** has no such key in stable, and its background can't read the theme. So the theme page, an offscreen
  document opened at every start of the background (an empty `onStartup` listener makes the browser start it as the
  browser starts), reads `prefers-color-scheme` once a second and reports a change, and the background calls
  `action.setIcon`. Once a second, not on the query's change event: the page never draws, and the event comes only as a
  page draws (live).
- **It follows light or dark,** not a custom theme's colours. The manifest's icons are black.

## Cross-browser

Every feature works in both builds.

- **The background:** a service worker on Chrome (no `window`), an event page on Firefox (has `window`). Never detect
  "am I the background?" from the environment: it calls `markBackgroundContext()`.
- **Browser-only features** (the theme page, Chromium only): gate at build time with `import.meta.env.CHROME` /
  `BROWSER`, per-browser entrypoint `include` / `exclude` and manifest keys, so the other build doesn't contain them.
- **Not verified on Firefox yet:** MAIN-world injection (Firefox supports `world` from 128), the Netflix metadata fetch
  with cookies (if they're missing, Firefox's `content.fetch()` fetches as the page), log persistence.
- **After an extension reload** a tab's script is orphaned until the page is refreshed; the popup says "Refresh the
  page to start PureStream".

## Conventions

- **Use `browser.*` (WXT's global), never `chrome.*`.** `@types/chrome` is deliberately not installed, so `tsc` rejects
  a Chrome-only API in shared code.
- **Imports are relative;** the one alias is WXT's `~` (`~/assets/style.css`). `defineBackground`,
  `defineContentScript` and `createShadowRootUi` are WXT auto-imports.
- **TypeScript is strict:** `tsconfig.json` only adds `jsx` to WXT's generated config. What's imported only as a type
  says `type` (`verbatimModuleSyntax`), an index read may be `undefined` (`noUncheckedIndexedAccess`), and an override
  says `override`.
- **Times are the content's:** anything that shows, reports or seeks a time goes through `content-time.ts`; only it and
  the adapters touch the player's timeline.
- **Never change data others read** (the session, the config, segments, the open panel): replace it, through its store
  or `set()`. Changing a value in place is fine inside the one function that owns it.
- **`neverthrow` for every failure.** Return `Result` / `ResultAsync`; never throw for a failure.
  - Each API that can fail is wrapped once with `fromThrowable`, named for what it does (no "safe" prefix): in `io.ts`
    when shared, otherwise beside its only caller (`play` in `usePreview`, `runInPage` in the background). Nothing calls
    such an API unwrapped.
  - Chain with arrow functions: `mapErr`, `andThen`, `andThrough`, `andTee` / `orTee`, `orElse`, `match` / `unwrapOr`.
    An early `if (result.isErr()) return` is fine. No generators (`safeTry`, `yield`), no `try` / `catch`, no `.catch()`.
  - Fire-and-forget: `void sendMessage(…)` (a wrapped call never rejects).
  - **Crash guards, not failure handling:** the frame loop's `try` (the sticky toast), the poll loop's (keeps polling)
    and React's `PanelBoundary`. MAIN-world scripts can't import neverthrow.
  - Errors are tagged unions (`"Scope::Variant"`) made by constructors (`PlatformErr`, `FetchErr`, `NetflixErr`).
    `ERROR_MESSAGES` in `error.ts` covers every tag, each message typed by its own error.
- **Logging:** `createLogger("<namespace>")`, a short message then one details object; log state changes, not every
  tick; never account data (Netflix's raw metadata) or the reporter ID. "Copy logs" starts with PureStream's version, so
  a bug report says which release it came from.
- **Naming:** components and their files in PascalCase, hooks `useX`, other files kebab-case; factories `createX`; a
  value derived from another `xOf(…)`; error constructors `<Scope>Err`.
- **Tests** (where each kind goes: `docs/testing.md`): test what PureStream does, not how it's built; a helper whose
  behaviour another test already covers gets no test of its own. WXT's Vitest plugin provides a fake `browser`, which
  `tests/setup.ts` resets before every test (nothing stored carries over), and it mocks the logger for every file; DOM
  tests start with `// @vitest-environment jsdom`. Mock only a module's edges (messaging, storage, logging, `fetch`),
  never the logic under test.
- **Prettier** (`pnpm run format`) formats the extension and every doc; run it before handing off.

## Recipes

- **Add a site:** `docs/sites.md`, _Adding a site_.
- **Add a message:** its constant in `messaging.ts`, then add it to `TabMessage` or `RuntimeMessage` (an API handler or
  a MAIN-world script needs only its registry entry), and handle it in the right listener.
- **Add an API call:** a handler in `apiHandlers` (`api/listings.ts`), called with `toBackground`; never a separate
  wrapper. The route and its query follow the contract (`docs/api.md`, _The contract with the extension_).
- **Add a config field:** the type and default in `config.ts`, a setter in `ui/popup/useConfig.ts`, a control in the
  popup, and `currentConfig()` where it's used. Unknown stored fields are ignored and missing ones get defaults, so
  older stored config keeps working.

## Debugging

- **Content script:** the page's DevTools console, filtered for `PureStream` (MAIN-world scripts log here too).
- **Background:** Chrome `chrome://extensions` → PureStream → service worker → Inspect; Firefox
  `about:debugging#/runtime/this-firefox` → Inspect.
- **Popup:** Chrome: right-click it → Inspect; Firefox: the same `about:debugging` window ("Disable Popup Auto-Hide").
- **Everything at once:** "Copy logs" in the popup's Settings copies every persisted log. Ask the reporter for it when you
  can't reproduce something.
- **Driving the dev Chrome** (`pnpm run live`, localhost:9222): `docs/testing.md`, _Driving the dev Chrome_.
