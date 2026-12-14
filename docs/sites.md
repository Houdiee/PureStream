# Sites

The streaming sites PureStream works on: how each one's page is read, where its time comes from, and how to drive it in
the dev Chrome. Read the root [`AGENTS.md`](../AGENTS.md) first.

Paths are relative to `extension/` unless they start at the root. "Live" marks a fact confirmed on the real site.

## Overview

Each site is an adapter in `platforms/`, implementing one interface:

```ts
type Platform = {
  name: PlatformName; // the site's key, stored on reports
  domain?: string; // where it is when not `<name>.com` (Apple TV: `tv.apple.com`)
  getListing(): Result<Listing, PlatformError>; // read live from the page
  getVideoElement(): Result<HTMLVideoElement, PlatformError>;
  // The player's own timeline, as one: time, length, seek (may be async; filtering waits for it to
  // land). Ads are stitched into it on most sites; only content-time.ts uses it.
  timeline: Timeline;
  // Only ads that can be seen have a content clock: it's read after each one.
  ads: { kind: "none" } | { kind: "undetected"; contentLength?() } | { kind: "detected"; playing(); contentClock: ContentClock };
  // Players that unmount their overlay (title, controls, clock) while not hovered.
  forceHover?(video): void; // holds a second, a deliberate limit
};

type ContentClock = { kind: "none" } | { kind: "player" } | OnScreenClock;

// The clock the player shows on screen: a countdown can't be built without the content's length.
type OnScreenClock = { kind: "onScreen"; read(); rounds: Rounding } & ({ counts: "up" } | { counts: "down"; contentLength() });
```

- **Every adapter** is `{ ...defaults, name, ...overrides }` and imports only from `platform.ts`, never `index.ts` (a
  circular import once left helpers `undefined`).
- **Every site states its `ads`** (none of it is in `defaults`), so a content clock can't be given to ads that can't be
  seen, and `contentClockOf` gives a site without seen ads the player's time.
- **`PLATFORMS`** is built from an object keyed by `PlatformName` whose keys must match each adapter's `name`, so a site
  can't be missing or misnamed. The manifest's matches follow from it.
- **Read only what is live on the page:** no caching across reads, except Netflix's metadata, which is fetched. Keep the
  site's own title text and numbering.

## Reading what's playing

**Movie or show** (`readListing`, shared by every adapter): only positive signs decide.

| Read in one pass                                                                   | Result                                        |
| ---------------------------------------------------------------------------------- | --------------------------------------------- |
| a show sign and a movie sign                                                       | `KindConflict`: never resolved by picking one |
| the episode line parses                                                            | show                                          |
| episodic text that doesn't parse (`looksEpisodic`)                                 | `EpisodeUnreadable`: never a movie            |
| the site's movie sign (Netflix metadata, Crunchyroll's and Paramount+'s page data) | movie                                         |
| the overlay block around the title holds only the title (`isTitleOnly`)            | movie                                         |
| a title plus other text (an unnumbered special, a rating)                          | `KindUnknown`                                 |
| nothing readable                                                                   | `TitleNotFound`                               |

Across sites a show shares only with real episode titles on both sides, so reading the episode title wherever a site
shows it is what widens sharing.

| Site          | Title / episode                                                                                                                                                                                                                | Movie sign                                                                          | Ads                                                                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| primevideo    | `.atvwebplayersdk-title-text:not(:empty)`; `.atvwebplayersdk-episode-info` "S4 E1 Episode title" (live)                                                                                                                        | the title's grandparent holds only the title (live)                                 | `.atvwebplayersdk-ad-timer-remaining-time`                                                                                                      |
| netflix       | the metadata API (`/nq/website/memberapi/release/metadata?movieid=…&materialize=true`, `credentials: include`, 10 s timeout, cached per video id), with the episode title; a show without this episode is `EpisodeUnreadable`  | metadata `type: "movie"`                                                            | `[data-uia="ads-info-container"]`                                                                                                               |
| hbomax        | `[data-testid="player-ux-asset-title"]`; `player-ux-season-episode` "S1 E2:" and the episode title on its own, `player-ux-asset-subtitle` (live)                                                                               | `content-metadata` holds only the title (live)                                      | `[data-testid="ad"]` while its `style.visibility` is `visible`: the whole break; the "Ad" label (`player-ux-ad-label`) leaves 30 s early (live) |
| paramountplus | the page's JSON-LD `TVEpisode` (live): the show is `partOfSeries.name`, the season `partOfSeason.seasonNumber`, the episode `episodeNumber` and its title `name`; read only once its `@id` is the address's video              | the page's JSON-LD `Movie`, naming the address's video in `mainEntityOfPage` (live) | `.ad-info-manager` while it has `show`: the whole break, from about a second after the video enters one (live)                                  |
| disneyplus    | `title-bug`'s shadow root: `[data-qa="title-bug.title"]`, and `title-bug.subtitle` "S1:E2 The Variant" with the episode title (live); gone with the controls, back on `forceHover` (live)                                      | `title-bug.titleButton` holds only the title (live)                                 | the player's state: `interstitials.currentSession` set (live)                                                                                   |
| crunchyroll   | the page's JSON-LD `TVEpisode` (live): the show is `partOfSeries.name`, the season `partOfSeason.seasonNumber`, the episode line its `name` after "\|" ("E2 - Episode title"); read only once its `@id` is the address's video | `name` repeats itself ("Suzume \| Suzume", live)                                    | `none`: no plan has ads                                                                                                                         |
| appletv       | `[data-testid="player-metadata-title"]`; `[data-testid="playback-view"] .subtitle-text` "S1, E1 · Episode title", both on the page while the controls are hidden (live)                                                        | `.video-metadata`, the block around the title, holds only the title (live)          | `none`: no ad plays inside a title (live); the pre-roll and the promos after have no content time                                               |

## Content time

`playback/content-time.ts`, with its pure rules in `playback/clock-rules.ts`.

**Every time the extension shows, reports or seeks is the content's own time, ads left out:** filtering, the scene
manager's timeline, the editor's Now and steppers, Preview, the report panel and Alt+R all go through `contentTimeNow`,
`seekContent`, `contentLengthNow` or `useContentTime`. Only `content-time.ts` and the adapters use the player's timeline
(filtering checks its skips in content time too).

- **One `ContentTime` per filtered video.** Its state is one union: off, in an ad, unread, glanced (the overlay only) or
  read.
- **Filtering uses `now`,** null unless read. The overlay uses `contentTimeNow`, which also takes a glance. While neither
  is known, nothing is filtered and Now is disabled.
- **`markContentTime`** (Alt+R) gives the time of a moment even while the clock is being read: the next reading places
  it, unless an ad or a seek comes first.
- **Times are shown as the site's clock rounds them** (`formatContentTime`; live: rounded down, they were a second off
  Prime Video's about half the time).

Where the time comes from is the `contentClock` of a site's detected ads. A site with no ads, or ads that can't be seen,
has only the player's time:

- **`none`:** the player's time is the content's until the first ad, which turns filtering off for the video. Every new
  site starts here, until it's checked live on an ad plan.
- **`player`:** the player's own time leaves ads out (Netflix's, HBO Max's, Paramount+'s and Disney+'s content time,
  live): an ad only pauses filtering.
- **`onScreen`:** the clock the player shows on screen (Prime Video's): `read`, with the site's `forceHover` to bring
  the controls up, and the content's length, required for a countdown. It's the only source of the time:
  - **Between readings the time moves with the player's:** the content time is the player's less the last reading's
    offset (player time − content time). Only playback keeps it. Nothing is assumed about where a site puts its ads or
    how it changes its stream, and ads are never timed.
  - **The clock is read again** (nothing filtered until then) when the video starts, after every ad, after every seek
    but our own or one back into what has played since the last reading, and when the video played on with no tick for
    over 2 s (a page frozen or throttled harder than a hidden tab's once a second, where an ad can come and go unseen).
    Every jump of the video's position fires `seeking`, whoever made it: the site's scrubber or keys, the site itself
    (Prime Video going back to a break, live), or us; a frame that sees the jump first counts too. Our own seek (a skip,
    "Watch it", Preview, the editor) is remembered until it lands, and keeps the time unless the site sends the video
    elsewhere.
  - **What has played since the last reading** (`readSpan`, in player time) is known: from where the stretch began
    (the start, the last ad or seek) to the furthest point played, joined across our own seek once playback goes on from
    where it landed (a site may send a skip past a break back to the break first). A seek within it keeps the time, so a
    rewind into a skipped scene is known at once.
  - **Paused before a reading** (a seek while paused, a video paused from the start), the overlay glances at the paused
    clock once its display has caught up (250 ms, the controls brought up if they aren't): the middle of the second
    shown, to within half a second. A clock still showing what it showed as the seek began hasn't caught up, and is
    looked at again every 250 ms (live: Prime Video pauses the video while it seeks, and its clock kept the old time
    until playback resumed). Now, Alt+R and the editor's seeks work with it; filtering still waits for a tick.
  - **The scene manager's timeline** is the stream's length less the last reading's offset (a countdown's length where
    there is one).
  - **A reading is a tick:** whenever the controls are up and the shown seconds tick over during playback, that instant
    is an exact whole second of the content, whoever brought the controls up. A clock rounded down (`rounds`) ticks at
    exactly the shown second, a countdown at shown + 1 seconds left (which needs the content's length); one rounded to
    the nearest, half a second earlier.
  - **A reading is waited for while playing,** with a fake hover of at most a second (a deliberate limit) only if the
    controls aren't up already. A pause, a seek, an ad, frames stopping (a hidden tab) or controls that hide on their
    own before a tick interrupt it (tried again). No clock within a second of the hover, or no tick in a second of
    playing once it shows, turns filtering `off` ("Couldn't read the player's clock, so nothing is filtered in this
    video"). The second gets 250 ms either side for a display redrawn on `timeupdate` (live: Prime Video's went to
    0:00:01 at 0.22 s and 0:00:02 at 1.54 s); a stall doesn't count (live: one after a seek failed a reading).
  - **Right after our own seek** (before playback goes on from where it landed), a clock that disagrees means the site
    sent the video elsewhere (live: Prime Video showed an unplayed break's position before playing it): the clock is
    read again, never taken for a missed ad.
  - **A broken ad selector** shows when the controls are up with no ad or seek seen and the clock disagrees with the
    time by a second or more (a tick, or a glance still off after the display moves on): an ad went unseen, and the next
    ones would be too. Filtering turns `off` ("Couldn't follow this video's ads, so nothing is filtered in this video").
    It shows only when the controls come up on their own; until then filtering can be off by the ad's length.
  - **A selector stuck on** (an ad still "playing" after it ended) leaves the ad toast up and nothing filtered, which
    the viewer sees. Prime Video's indicator stays about 1.6 s past every ad (live), so telling a stuck one apart would
    need a time limit.

## MAIN-world scripts

What a site keeps in its page's own world (its player APIs) is read by scripts run there, exported from
`platforms/*.ts` and registered in `platforms/main-world.ts`, called with `toMainWorld` (`docs/extension.md`,
_Messaging_).

- **They're serialized into the page:** they can't close over module scope (each finds what it needs again itself),
  arguments and results must be JSON-serializable (a promise is waited for), and they log with a plain `console.log`.
- **Their message carries `args` as a list** (`[]` for none: `executeScript` rejects `[undefined]`).
- **Events must be built in the MAIN world:** an isolated-world `new PointerEvent` fails the page's `instanceof` checks
  (live).

## Each site

Each site's facts, then how to drive it in the dev Chrome (`pnpm run live`, `docs/testing.md`, _Driving the dev
Chrome_). "In the page's world" is `pnpm run live eval '<js>' --main`.

### Netflix (`netflix`)

- **The pause ad** (after a while paused, on titles with ads; reliably on Steel Ball Run) stops every `click` at the
  window on its way down, while presses (`pointerdown`, `mouseup`) still arrive. No dialog, `inert` or cover: the
  overlay stays on top. Hence the overlay's click relay (`docs/ui.md`, _The overlay_).
- **Listing:** the metadata API. Without `materialize=true` the request hangs. Never log the raw metadata (account
  data). Network or HTTP failures retry after 10 s; an unparseable response is final.
- **Time, length and seek** all go through the page's player API (MAIN world, one request at a time, as Disney+), so
  they agree. `contentClock: player`: the time is `getCurrentTimeBySessionId`, the content's own, which the progress bar
  shows (live: held through an ad, while the player's `getCurrentTime` and the video's time count it). `seek` takes the
  same time, and `getDuration` is the content's length (live). The time is unknown (nothing filtered) until the player
  answers for the video in hand: never the video's own time, which counts the ads. A failed player read retries on the
  next; a failed seek message is logged (filtering's skip check tells the viewer).
- **Its time moves in steps of about 0.25 s,** so a scene's start is caught up to 0.25 s late there (live). Taking the
  time from the video between Netflix's updates would close that.
- **Its time reads a seek's target as soon as it's asked,** before the video moves, and it runs one seek at a time,
  finishing its own before ours (live).
- **Ads:** its playback state (`getPlaybackStateBySessionId`) lists the breaks: position, length, played. On a plan with
  ads, they play in the same video and its time includes them (live). Filtering pauses through each break and picks up
  the moment it ends; a scene 5 s after a break was skipped from its start; a seek past a break plays the break first
  ("Ad 1 of 2"), then lands at the target, where a scene was skipped in the same instant (live). During a break the
  video element's own time can restart near 0, in the same element and source.
- **The next episode** is a new video.

In the page's world:

```js
const vp = netflix.appContext.state.playerApp.getAPI().videoPlayer;
const id = vp.getAllPlayerSessionIds()[0];
vp.getCurrentTimeBySessionId(id); // content time (ms), ads left out: PureStream's time
vp.getVideoPlayerBySessionId(id).getCurrentTime(); // playback time (ms), ads counted
vp.getVideoPlayerBySessionId(id).seek(25000); // seeks in content time, as a viewer's skip does
vp.getPlaybackStateBySessionId(id).adBreaks; // locationMs, duration, hasPlayed
```

- An ad shows `[data-uia="ads-info-container"]`. A break can be empty (no length) and not play. Reloading the page
  makes every break unplayed again.
- **Keys reach the player only while it has focus:** click the video (it pauses) and press Space. `m` mutes.
- **The episode list** (`button[data-uia="control-episodes"]`) only shows in a wide window; an episode plays from its
  item's `button`.
- **The progress bar's knob** (`[data-uia="timeline-knob"]`, `aria-valuenow` in ms) shows the content time while the
  controls are up.
- **Its profile picker** ("Who's watching?") can come up on a navigation: pick the profile to test with
  (`button[data-uia^="profile-selector+tile"]`).

### Prime Video (`primevideo`)

- **`forceHover`:** a fake hover brings the controls up within 0.1 s; they stay up a few seconds, and while scrubbing
  (live).
- **`contentClock: onScreen`:** `#atvwebplayersdk-time-indicator` ("0:00:14", live), counting up, leaving ads out,
  rounded to the nearest second (live), mounted only while the controls are up. During an ad it shows the content's
  position, still (live).
- **Ads aren't fixed in the stream:** a stream before an ad is longer by exactly that ad, and a skip past a break goes
  back to the break and plays it there, the stream growing by its length, and the whole content moves by it, before
  the break too (live). Once, after the opening ad, the stream went back to the episode's length (live). An ad doesn't
  play while the tab is hidden. The countdown (`Ad` + the break's time left) goes about 1.6 s after "0:01" (live).
- **Pre-rolls:** one plays on a fresh title, but not on one opened soon after another ad (live); none on resuming
  mid-episode. After a pre-roll, an episode can play through with no break. A played break adds its length to
  `video.duration` and to every later "clock read" offset.
- **The next episode** is a new video (live).

Driving it:

- **Seek as a viewer does:** the arrow keys (`key ArrowRight`) or a click on the progress bar. Prime pauses the video
  while it seeks, and its clock keeps the old time until playback resumes. Going back over a played break jumps over it
  (a second seek).
- **Keys reach the player only while it has focus:** click the video once (it pauses; Space plays). Esc then closes the
  player.
- **The progress bar** (`#dv-web-player input[type=range]`, 3 px high, shown with the controls) is the content's share:
  click at `left + width × content / length`, where the length is `video.duration` before any ad played. A mouse move
  first brings the controls up.
- **Opening an episode:** the `t` parameter is ignored (Prime resumes where it left off); play from the show page's
  list (`a[data-testid=episodes-playbutton][href*="<detail id>"]`, the visible one is first) with `click-el`. After
  closing the player (its "Close player" button sits where the page's "Menu" is), move the mouse away first, or the
  menu opens and takes the next click.
- **A video that starts without an ad** (a movie's first reading): open one right after a pre-roll.
- **Opened by URL, a video starts muted** (Chrome's autoplay rule without a click): unmute with Prime's own button
  before a mute test.
- **Each "clock read"** logs `offset` (player − content): it must stay steady between ads.

### HBO Max (`hbomax`)

- **The page's player** (MAIN world), held by a component above `[data-testid="playerContainer"]` (nine levels up,
  live), found by its `seek` and `_playbackEngineAdapter`: `_getCurrentPlayhead()` gives the stream's and the content's
  time, the content's held through an ad (live), and `seek(ms)` takes the content's (live). `contentClock: player`.
- **It answers a request late,** so the time is the video's own less the player's offset (stream less content): right
  the moment a seek begins (live: read late, a rewind into a skipped scene showed for 60 ms). Within a source only an
  ad changes the offset, since a seek across a break swaps the source (live): the time is unknown from an ad, or on
  another source, until the player answers.
- **A seek across a break swaps the source** in the same element, as long to the microsecond (live): the same video.
- **It ignores seeks until its timeline is ready** (`_isEngineReady`, `_isTimelineReady`; live: a skip on opening
  mid-scene landed 5 s late), so the time is unknown until then. A seek set on the video instead froze the player's
  clock for up to 45 s (live).
- **The length** is the seek bar's `aria-valuemax` (live). The overlay stays on the page while hidden: no `forceHover`.
- **Ads:** a pre-roll of about 30–45 s plays on a fresh load. The breaks move between loads, and a break a seek jumps
  over is sometimes played first, sometimes not (live).

In the page's world:

```js
// The player, held by a component above the player's container, found by what it can do.
let fiber = ((el) => el[Object.keys(el).find((k) => k.startsWith("__reactFiber$"))])(
  document.querySelector('[data-testid="playerContainer"]'),
);
// …walk fiber.return, and each fiber's hooks (memoizedState, then .next), for an object with seek and _playbackEngineAdapter
player._playbackEngineAdapter._getCurrentPlayhead(); // { streamPlayheadMs, contentPlayheadMs }
player.seek(1405000); // content time, ms
```

- **Opened by address, a video waits paused** (Chrome's autoplay rule on a site not used much): click the video (it only
  takes focus), then `key Space`.
- **The seek bar** (`[data-testid="player-ux-scrubber-position"]`): its value is a percentage, its `aria-valuemax` the
  content's length; a click at `left + width × time / length` seeks there.

### Paramount+ (`paramountplus`)

- **The page's player** (AVIA, MAIN world: `avia.retrieveVideoPlayer(avia.getVideoPlayerIds()[0])`, a promise) lists
  its breaks where they sit in the video (`getAdBreakTimes()`, `streamTimeStart` to `streamTimeEnd`) and gives the
  content's length (`contentDuration`). `contentClock: player`.
- **The time** is the video's own less the breaks before it (live: the player's `contentTime` to its 0.25 s steps,
  after seeks both ways), so a seek is known the moment it begins. It's unknown inside a break, and until the breaks
  and the content add up to the video's length (live: to the millisecond; for about 2 s after the player is ready it
  lists no breaks and a length of 0).
- **Ads:** each load stitches in other ads at the same places in the content (live), so the breaks are kept with the
  video's source. `seek(seconds)` takes the content's time: past an unplayed break it plays the break first, then lands
  at the target (live); played breaks are passed over both ways (live).
- **A video opened by address resumes** where the account left off, the breaks before it counted as played (live); it
  can resume into a break.
- **The player's title block is empty,** and its clock (`.controls-progress-time`) stands still, while the controls are
  hidden (live): neither is used.
- **The next episode, and every way out of the player, is a new page** (live). A movie's address is its page, where
  it starts on Watch Now (`.watchMovieButton`).
- **A paused video is covered by a display ad** (`.pause-panel`), which isn't a break: the time stays known (live).

In the page's world:

```js
const player = await avia.retrieveVideoPlayer(avia.getVideoPlayerIds()[0]);
player.contentTime; // the content's time, ads left out (updated about every 0.25 s); streamTime is the video's
player.getAdBreakTimes(); // each break: streamTimeStart, streamTimeEnd (the video's time), start (content), played
player.seek(1000); // content time, seconds; an unplayed break before the target plays first
```

- **Never click a paused video:** the display ad covers it, and a click opens what it promotes in a new tab (live). A
  click on a playing video pauses it, and Space doesn't play it again; "Click to return to the video"
  (`.pause-panel-return-button`) does. Scrolling it into view (`click-el`) scrolls the player's own box
  (`.aa-player-skin`) too: `goto` the page again to put it back.
- **Its own seek controls:** `.btn-rewind` and `.btn-fast-forward` (10 s), and the seek bar (`.seek-bar-background`, the
  content's share: `left + width × time / length`). Its Full Screen button (`.btn-fullscreen`) does nothing in the dev
  Chrome.
- **The header and the controls hide while the video plays:** a mouse move over the video brings the controls up (Next
  Episode is `.btn-next`), one at the top of the page the header.

### Disney+ (`disneyplus`)

- **Everything comes from the page's player,** `<disney-web-player>` (MAIN world: `.stateStore.getState()`), checked
  live on an ad plan. `contentClock: player`.
  - `player.core.timeline.timeline.playheadPositionMs` and `programDurationMs` are the content's own, ads left out (held
    at 737.667 s through a mid-roll, then went on from there).
  - `player.extensions.interstitials.currentSession` is set for exactly as long as an ad plays; `interstitials.data`
    lists the breaks in content time (a 45 s pre-roll, then mid-rolls, the same on every load).
  - Its seek, `.mediaPlayer.seek(ms)`, takes the content's time (seek(725000) landed at 725.0 s).
- **The video's own time is no clock:** it starts again at every seek and ad, in the same source (45.56 → 20.07 s on a
  seek to 600 s).
- **The playhead moves in steps of about 265 ms,** so the time is its last new value plus what the video has played
  since, and unknown from any jump of the video's time until the playhead moves again. A new value up to 0.3 s behind
  that estimate is the answer's own lag (the playhead is read in the page before the video's time is), so it's kept
  from stepping the time back, which would read as a rewind.
- **Its length comes from its player,** so a new video can't be measured at once.
- **Its parts sit in open shadow roots** (`title-bug`, `time-remaining-indicator`, `ad-badge-overlay`…); `click-el`
  reaches them too.
- **Keys,** with the player focused: ← and → 10 s, M the sound. Its back arrow (`[data-qa~="title-bug.backArrow"]`)
  closes the player.

In the page's world:

```js
const player = document.querySelector("disney-web-player");
const state = player.stateStore.getState();
state.player.core.timeline.timeline.playheadPositionMs; // the content's time, ads left out (steps of about 265 ms)
state.player.core.timeline.timeline.programDurationMs; // the content's length
state.player.extensions.interstitials.currentSession; // set while an ad plays
state.player.extensions.interstitials.data; // the breaks: startPosition (content, ms), duration
player.mediaPlayer.seek(600000); // content time, ms
```

- **A video's address is `/play/<id>`,** and plays from where the account left off. Its title's page
  (`/browse/entity-…`) lists the episodes' play links.
- **The controls hide while it plays,** and the title with them; a mouse move over the video brings them up.
- **Never click "Learn More" on an ad.**

### Crunchyroll (`crunchyroll`)

- **The video is in the page,** not a frame (live). `ads: none`: no plan has ads.
- **Its player (Bitmovin) ignores a seek set on the video:** one back never loads (live), one forward waits for the
  download to reach it. `seek` goes through the timeline (`input.timeline-slider`: mouse down, its value, mouse up, in
  0.25 s steps, rounded up), which lands within half a second either way (live). The player's own time and length are
  the video's.
- **What's playing** is the page's JSON-LD, not what's on screen. `og:title` and the `name` start with the season's name
  ("Season 2", "… Mugen Train Arc"), never the show's (live), so the show comes from `partOfSeries.name`.
- **Season numbers** count every season in the show's list, specials and movies too (live: Demon Slayer's Mugen Train
  Arc is 4, its movie 2, filed as a show with one episode); episodes start again at 1 in each season (live).
- **The page fills its data in after loading:** within about a second while the window is on screen, far later in a
  covered window (live).
- **Leaving the player** is a link to the show's page (`[data-t="show-title-link"]`).

Driving it:

- **What's playing:**
  `[...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent))`; its
  `TVEpisode` has the show (`partOfSeries.name`) and the season's number (`partOfSeason.seasonNumber`).
- **Opening a title:** episodes and movies are both `/watch/<id>/<slug>`; a movie's page is under `/series/` like a
  show's. A watch page resumes where the account left off.
- **Seasons** are switched on the show's page with `[data-t="next-season"]` and `[data-t="previous-season"]`
  (`click-el`).
- **Signing in** can ask for an email check (`/challenge-required`): do it by hand, then `goto` the page again.

### Apple TV (`appletv`)

- **On `tv.apple.com`** (`domain`). The player is a dialog (`[data-testid="playback-view"]`) over the show's, episode's
  or movie's page, whose address doesn't change; the page plays it on its first `capsule-button` ("Play", or its
  progress).
- **The video holds more than the content** (live, on an ad plan): a pre-roll (an 8 s sting, then promos for its other
  titles: 36, 42 and 106 s on three titles), the movie or episode, then promos. The player's item lists them (MAIN
  world: `MusicKit.getInstance().nowPlayingItem.hlsMetadata`: `pre-roll.duration`, `feature.duration`,
  `mid-roll.count`, `post-roll.*`), so the content's time is the video's less the pre-roll. The pre-roll and the
  promos after have no content time, so nothing is filtered there, and they aren't announced as ads (`ads: none`).
- **No mid-roll was seen** (`mid-roll.count` 0 on all three): a stream with one fails closed, nothing filtered.
- **Its own clock** (in `amp-playback-controls-progress`'s shadow root) counts the whole video, pre-roll included (live:
  0:34 elapsed and 1:48:57 left adding up to it), so it reads ahead of PureStream's by the pre-roll.
- **A seek set on the video** lands and plays on, both ways (live).
- **The show page's background video** is in a shadow root, out of the default's reach.
- **Closing:** `[data-testid="close-button"]`. Navigating away while it plays asks "Leave site?" (live), which blocks
  the tab until answered; the live tests' tab handle answers it (`tabHandle`).

In the page's world:

```js
const item = MusicKit.getInstance().nowPlayingItem;
item.hlsMetadata; // the stream: "pre-roll.duration", "feature.duration" (the content), "mid-roll.count", "post-roll.*"
MusicKit.getInstance().currentPlaybackTime; // the whole video's, as its on-screen clock: pre-roll included
```

- **A promo** has "+ Add" and "Skip": never press Add.
- **Its controls hide while it plays;** a mouse move over the video brings them up. Its 10 s skips are
  `playback-controls-skip-back` and `-forward`.
- **The storefront follows the address** (`/au/`, `/us/`): use your account's region.

## Adding a site

1. Add its name to `PLATFORM_NAMES` in `model.ts`, to `validPlatforms` in `api/internal/listing/listing.go` (or every
   save fails with "Invalid platform") and to the website's share page (`website/src/share.ts`), and its name as
   viewers know it to `SITE_NAMES` in `share/link.ts`.
2. Create `platforms/<name>.ts`: `{ ...defaults, name, ads, getListing, … } satisfies Platform`, with a `domain` when
   the site isn't `<name>.com`, and add it to `BY_NAME` in `platforms/index.ts`.
   - `ads`: detected with its selector and `contentClock: { kind: "none" }`, or `undetected` until one is found. Its
     `contentClock` changes from `none` only after the live checks on an ad plan.
   - `getListing`: built on `listingFromLine` or `readListing`, a movie sign only from positive evidence, and the
     episode title wherever the site shows one.
3. Player state hidden from the content script: export a MAIN-world script, add its constant to `messaging.ts` and it
   to `mainWorldScripts`, and call it with `toMainWorld`.
4. New error tags go into `PlatformError` and `ERROR_MESSAGES`.
5. Its `tests/live/sites.ts` entry, its live tests, and the checks by hand (`docs/testing.md`).
6. Its facts and how to drive it here, under _Each site_.
7. The website's list of sites and the README's strip of their logos (`docs/website.md`, _Conventions_).
