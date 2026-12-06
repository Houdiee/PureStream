import { createLogger } from "../logger";
import { toast } from "../toast";
import { adPlaying, contentClockOf, type Platform } from "../platforms/platform";
import { formatClock, type Rounding } from "../time";
import type { OffReason } from "../session/session";
import { agrees, contentTimeOf, isTick, SHOWN_RESOLUTION, tickTime } from "./clock-rules";

const log = createLogger("content-time");

// The content's own time (ads left out), for every part of the extension: filtering, the scene
// manager, the editor and reporting. One per filtered video; others reach it through the functions
// below.
export type ContentTime = {
  // Now, read from the site's clock; null while it isn't (not read yet, after an ad or a seek).
  now: () => number | null;
  // Now for the overlay: also, while paused before a reading, the paused clock's second.
  overlayNow: () => number | null;
  // The overlay's time at this moment, once known: while the clock is being read, the reading places
  // it (nothing moved the offset in between). Null in an ad, or if an ad or a seek comes first.
  mark: () => Promise<number | null>;
  // Seeks to a content time; false while it can't be placed.
  seek: (time: number) => boolean;
  // The content's length, ads left out, when known.
  length: () => number | null;
  rounds: Rounding;
  // Every frame and pass: follows ads, playback and the controls.
  update: () => void;
  stop: () => void;
};

let current: ContentTime | null = null;

// The overlay's time (the scene manager, the editor, Alt+R): to within half a second while paused
// before a reading.
export const contentTimeNow = () => current?.overlayNow() ?? null;
export const markContentTime = () => current?.mark() ?? Promise.resolve(null);
export const seekContent = (time: number) => current?.seek(time) ?? false;
export const contentLengthNow = () => current?.length() ?? null;
// A content time as the site's own clock shows it (live: rounded down, it was a second off Prime
// Video's about half the time).
export const formatContentTime = (time: number) => formatClock(time, current?.rounds ?? "down");

// A reading waits as long as a fake hover holds the controls up for the clock to show.
const READ_MS = 1000;
// One step of playback between two frames is milliseconds; more is a seek, or frames stopped (paused, the tab hidden).
const MAX_STEP_S = 0.5;
// A clock redrawn on timeupdate (at least every 250 ms) can show a tick that late.
const DISPLAY_LAG_MS = 250;
// Filtering ticks on even with no frames drawn, a hidden tab's once a second; a longer gap is time no
// tick saw (the page frozen or throttled harder), in which an ad may have come and gone.
const UNWATCHED_MS = 2000;
// Playback can't run ahead of real time by more than a few frames' jitter; more is a seek or a scrub.
const FRAME_SLACK_S = 0.1;
// Our own seek lands where it was sent, as filtering checks it.
const OWN_SEEK_SLACK_S = 1;

// A stream as long as the content, to within a second, has no ads stitched into it.
const NO_ADS_SLACK_S = 1;

const AD_MESSAGE = "Ad playing. Filtering is paused and picks up again once the ad ends";
// Only playback carries the time between readings: an ad went unseen, and the selector would miss the next ones too.
const MISSED_AD = "the clock disagrees with the time with no ad or seek seen, so the ad selector is broken: filtering off";

// How the content's time is known: off for this video; in an ad; not read since the last ad, seek or
// playback no frame saw; glanced at on the paused clock (to within half a second, for the overlay
// only); or read at a tick. `offset` is player time − content time.
type Timing =
  { kind: "off" } | { kind: "ad" } | { kind: "unread" } | { kind: "glanced"; offset: number } | { kind: "read"; offset: number };

export const createContentTime = ({
  platform,
  video,
  onOff,
  onKnown,
  onViewerJump,
}: {
  platform: Platform;
  video: HTMLVideoElement;
  // Filtering can't go on in this video; `replaces` is the ad toast, if open, for the news to take the place of.
  onOff: (reason: OffReason, replaces: string | null) => void;
  // The content time just became known again (read, or an ad ended): filter at once.
  onKnown: () => void;
  // The viewer jumped (not us), from one content time to another, once its landing is known.
  onViewerJump?: (from: number, to: number) => void;
}): ContentTime => {
  const clock = contentClockOf(platform);
  const playerNow = () => platform.timeline.time(video);
  const streamNow = () => platform.timeline.length(video).unwrapOr(null);
  // At the start and after every ad: an on-screen clock waits for a reading; any other clock is the
  // player's own time.
  const initial: Timing = clock.kind === "onScreen" ? { kind: "unread" } : { kind: "read", offset: 0 };

  let timing: Timing = initial;
  let adToastId: string | null = null;
  // The player time when it last moved, and when, to tell playback from a seek.
  let lastMove = { player: playerNow(), wall: performance.now() };
  // The seconds the on-screen clock showed last frame, while it was visible.
  let lastShown: number | null = null;
  // A glance that disagreed, kept until the display shows another second: a display can lag a seek.
  // One still off then means an ad went unseen.
  let disagreedAt: number | null = null;
  // A reading in progress: when it began, the player time when the clock first showed, whether it
  // brought the controls up itself, and whether something (a pause, a seek, an ad, frames stopping)
  // got in the way.
  let reading: { since: number; seen: number | null; revealed: boolean; interrupted: boolean } | null = null;
  let lastUpdate = performance.now();
  // From the last reading: the stream less its offset.
  let contentLength: number | null = null;
  // Where our own seek was sent, until it lands (it may be seen in a frame and in its event).
  let ownSeek: number | null = null;
  let glanceTimer: ReturnType<typeof setTimeout> | undefined;
  // What the clock showed as the last seek began: a paused clock still showing it hasn't caught up (live:
  // Prime Video's kept the old time while it sought, three times out of three).
  let shownAtSeek: number | null = null;
  // The player times the read offset holds for: played since the stretch began (where the start, the
  // last ad or seek left off), joined across our own seek once playback goes on from where it landed
  // (a site may send a skip past a break back to the break first: Prime Video, live). A seek within is
  // known at once.
  let stretchFrom = playerNow();
  let readSpan: { from: number; to: number } | null = null;
  let landing: number | null = null;
  const restartStretch = () => {
    stretchFrom = playerNow();
    readSpan = null;
    landing = null;
  };
  // The content time on the last frame no seek was under way, and where the viewer's jump in progress
  // left from: a seek already reads its target when it's announced.
  let lastContent: number | null = null;
  let jumpFrom: number | null = null;
  // Marks made while the clock was being read: the player time of each, placed by the next reading.
  let waitingMarks: { player: number; place: (time: number | null) => void }[] = [];

  const placeMarks = (offset: number | null) => {
    for (const mark of waitingMarks) mark.place(offset === null ? null : contentTimeOf(mark.player, offset));
    waitingMarks = [];
  };

  const countdownLength = () =>
    clock.kind === "onScreen" && clock.counts === "down" ? clock.contentLength().unwrapOr(undefined) : undefined;
  const contentAt = (player: number) => (timing.kind === "read" ? contentTimeOf(player, timing.offset) : null);
  const overlayAt = (player: number) => (timing.kind === "read" || timing.kind === "glanced" ? contentTimeOf(player, timing.offset) : null);
  const forget = (why: string) => {
    if (timing.kind !== "read" && timing.kind !== "glanced") return;
    if (timing.kind === "read") log.info("content time unknown until the clock is read", { why, player: playerNow() });
    timing = { kind: "unread" };
  };
  const resetLastMove = () => {
    lastMove = { player: playerNow(), wall: performance.now() };
    lastShown = null;
  };
  const turnOff = (reason: OffReason) => {
    timing = { kind: "off" };
    placeMarks(null);
    const adToast = adToastId;
    adToastId = null;
    onOff(reason, adToast);
  };
  const known = () => {
    if (adToastId) toast.close(adToastId);
    adToastId = null;
    onKnown();
  };

  // An ad is stitched into the stream: without a content clock it shifts every later time for good.
  const adStarted = () => {
    if (clock.kind === "none") {
      log.warn("ad seen, filtering off for the rest of this video");
      return turnOff("ads");
    }
    if (timing.kind !== "ad") {
      log.info("ad started, filtering paused");
      adToastId = toast.warn(AD_MESSAGE, { duration: null });
    }
    timing = { kind: "ad" };
    jumpFrom = null;
    placeMarks(null);
    readSpan = null;
    if (reading) reading.interrupted = true;
  };
  // The ad toast stays until the time is known again: at once for the player's own time, at the next
  // reading for an on-screen clock.
  const adOver = () => {
    timing = initial;
    restartStretch();
    resetLastMove();
    log.info("ad over");
    if (clock.kind === "player") known();
  };
  // On a site whose ads can't be seen: a stream no longer than the content has none. Anything else
  // (longer, or the content's length unknown) is taken to have them.
  const adsUnseen = () => {
    if (platform.ads.kind !== "undetected") return false;
    const content = platform.ads.contentLength?.().unwrapOr(null) ?? null;
    const stream = streamNow();
    return content === null || stream === null || stream - content > NO_ADS_SLACK_S;
  };

  // Follows the on-screen clock: a tick seen while the video plays is an exact reading, whoever brought
  // the controls up.
  const observe = (unwatched: boolean) => {
    if (clock.kind !== "onScreen") return;
    const player = playerNow();
    const wall = performance.now();
    const step = player - lastMove.player;
    const playable = step <= ((wall - lastMove.wall) / 1000) * video.playbackRate + FRAME_SLACK_S;
    // A seek, seen before its event comes.
    if (video.seeking || step < 0 || !playable) jumped();
    else if (unwatched && step > MAX_STEP_S) {
      forget("played unwatched");
      restartStretch();
      placeMarks(null);
    }
    // The frame a pause is first seen in still carries the last few ms of playback; a time that holds
    // across frames while the video plays is still playing.
    const playing = !video.seeking && step >= 0 && step < MAX_STEP_S && playable && (step > 0 || !video.paused);
    if (player !== lastMove.player) lastMove = { player, wall };
    if (playing && step > 0 && readSpan) {
      if (landing !== null && player > landing) readSpan = { from: Math.min(readSpan.from, landing), to: Math.max(readSpan.to, player) };
      else if (landing === null) readSpan = { ...readSpan, to: Math.max(readSpan.to, player) };
      if (player > (landing ?? -Infinity)) landing = null;
    }

    const shown = clock.read();
    if (shown.isErr()) {
      // Controls that hid on their own before a tick: read again, bringing them up.
      if (reading && !reading.revealed && reading.seen !== null) reading.interrupted = true;
      return void (lastShown = null);
    }
    if (reading) reading.seen ??= player;
    const length = countdownLength();
    const ticked = lastShown !== null && playing && isTick(lastShown, shown.value, clock);
    if (reading && lastShown !== null && shown.value !== lastShown && !ticked) reading.interrupted = true;
    lastShown = shown.value;
    if (ticked) return tick(player, shown.value, length);

    const expected = contentAt(player);
    if (agrees(expected, shown.value, clock, length)) return void (disagreedAt = null);
    if (landing !== null) return sentElsewhere(player, shown.value);
    if (disagreedAt === null || disagreedAt === shown.value) return void (disagreedAt = shown.value);
    log.error(MISSED_AD, { player, shown: shown.value, expected });
    turnOff("adsMissed");
  };

  const tick = (player: number, shown: number, countdown: number | undefined) => {
    if (clock.kind !== "onScreen") return;
    const content = tickTime(shown, clock, countdown);
    if (content === null) return;
    const expected = contentAt(player);
    disagreedAt = null;
    if (expected !== null && Math.abs(expected - content) < SHOWN_RESOLUTION) return;
    if (expected !== null && landing !== null) return sentElsewhere(player, shown);
    if (expected !== null) {
      log.error(MISSED_AD, { player, content, expected });
      return turnOff("adsMissed");
    }
    const offset = player - content;
    log.info("clock read", { player, content, offset });
    timing = { kind: "read", offset };
    readSpan = { from: stretchFrom, to: player };
    landing = null;
    placeMarks(offset);
    shownAtSeek = null;
    const stream = streamNow();
    if (stream !== null) contentLength = stream - offset;
    reading = null;
    known();
  };

  // Not read here: wait for the next tick, showing the controls only if the clock isn't on screen. No
  // clock, or no tick in a second of it on screen while playing, means it can't be read: filtering
  // turns off.
  const readIfNeeded = (framesStopped: boolean) => {
    if (clock.kind !== "onScreen" || (timing.kind !== "unread" && timing.kind !== "glanced")) return void (reading = null);
    if (reading) {
      reading.interrupted ||= framesStopped || video.paused || video.seeking || document.hidden;
      // A second of playing from when the clock shows, so a stall after a seek doesn't count (live: one
      // failed a reading and turned filtering off), with the display's lag either side: a change can come
      // early and the next late (live: Prime Video's went to 0:00:01 at 0.22 s, 0:00:02 at 1.54 s). Not
      // shown at all: a second of the hover.
      const waited =
        reading.seen === null
          ? performance.now() - reading.since >= READ_MS
          : playerNow() - reading.seen >= (READ_MS + 2 * DISPLAY_LAG_MS) / 1000;
      if (!waited) return;
      const { interrupted, seen, revealed } = reading;
      reading = null;
      if (interrupted) return;
      log.error("couldn't read the on-screen clock", { found: clock.read().isOk(), seen: seen !== null, revealed });
      return turnOff("clock");
    }
    if (video.paused || document.hidden) return;
    const up = clock.read().isOk();
    reading = { since: performance.now(), seen: up ? playerNow() : null, revealed: !up, interrupted: false };
    if (!up) platform.forceHover?.(video);
  };

  // Paused before a reading: the clock's second once its display has caught up, so Now and Alt+R work.
  // Filtering still waits for a tick.
  const glanceWhenPaused = () => {
    if (clock.kind !== "onScreen" || !video.paused || timing.kind !== "unread") return;
    if (clock.read().isErr()) platform.forceHover?.(video);
    clearTimeout(glanceTimer);
    glanceTimer = setTimeout(glance, DISPLAY_LAG_MS);
  };
  const glance = () => {
    if (clock.kind !== "onScreen" || !video.paused || timing.kind !== "unread") return;
    const shown = clock.read();
    if (shown.isErr()) return;
    if (shown.value === shownAtSeek) return void (glanceTimer = setTimeout(glance, DISPLAY_LAG_MS));
    const content = tickTime(shown.value, clock, countdownLength());
    if (content === null) return;
    // The middle of the second shown.
    const offset = playerNow() - content - 0.5;
    log.info("paused clock glanced", { player: playerNow(), shown: shown.value, offset });
    timing = { kind: "glanced", offset };
    placeMarks(offset);
    shownAtSeek = null;
  };

  // Our own seek, not played on from yet, and a clock showing another time: the site sends the video
  // elsewhere (live: Prime Video showed an unplayed break's position before playing it). Read again.
  const sentElsewhere = (player: number, shown: number) => {
    log.info("the clock disagrees just after our seek: the site sent it elsewhere, read again", { player, shown });
    forget("our seek sent elsewhere");
    restartStretch();
    placeMarks(null);
    disagreedAt = null;
  };
  const ownJump = () => ownSeek !== null && Math.abs(playerNow() - ownSeek) < OWN_SEEK_SLACK_S;
  const withinKnown = () => timing.kind === "read" && !!readSpan && playerNow() >= readSpan.from && playerNow() <= readSpan.to;
  // Every jump of the video's position fires `seeking`, whoever made it: the site's scrubber or keys,
  // the site itself (Prime Video going back to a break, live), or us. Ours keeps the time.
  const jumped = () => {
    if (ownJump()) return;
    if (withinKnown()) return void (landing = null);
    forget("seek");
    restartStretch();
    placeMarks(null);
  };
  const onSeeking = () => {
    if (clock.kind === "onScreen") shownAtSeek = clock.read().unwrapOr(null);
    if (!ownJump() && withinKnown()) log.info("seek back into what was read, time kept", { player: playerNow() });
    jumped();
    resetLastMove();
  };
  const onSeeked = () => {
    ownSeek = null;
    resetLastMove();
    glanceWhenPaused();
  };
  // Any site's: a seek not ours is the viewer's jump.
  const onViewerSeeking = () => {
    if (!ownJump()) jumpFrom ??= lastContent;
  };
  const onViewerSeeked = () => {
    if (clock.kind !== "onScreen") ownSeek = null;
  };
  video.addEventListener("seeking", onViewerSeeking);
  video.addEventListener("seeked", onViewerSeeked);
  if (clock.kind === "onScreen") {
    video.addEventListener("seeking", onSeeking);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("pause", glanceWhenPaused);
    glanceWhenPaused();
  }

  const self: ContentTime = {
    now: () => contentAt(playerNow()),

    overlayNow: () => overlayAt(playerNow()),

    mark: () => {
      const now = overlayAt(playerNow());
      if (now !== null || timing.kind !== "unread") return Promise.resolve(now);
      log.info("marked while the clock is being read, placed once it is", { player: playerNow() });
      return new Promise((place) => waitingMarks.push({ player: playerNow(), place }));
    },

    seek: (time) => {
      if (timing.kind !== "read" && timing.kind !== "glanced") return false;
      ownSeek = time + timing.offset;
      landing = ownSeek;
      // A site may still be landing the viewer's jump as ours starts (live: Netflix runs one seek at a time).
      jumpFrom = null;
      platform.timeline.seek(video, ownSeek);
      return true;
    },

    // For an on-screen clock, the scene manager's scale.
    length: () => (clock.kind === "onScreen" ? (countdownLength() ?? contentLength) : streamNow()),

    rounds: clock.kind === "onScreen" ? clock.rounds : "down",

    update: () => {
      const wall = performance.now();
      const gapMs = wall - lastUpdate;
      // Frames stopped (paused, the tab hidden): a reading isn't judged on time it didn't watch.
      const framesStopped = gapMs > MAX_STEP_S * 1000;
      lastUpdate = wall;
      if (timing.kind === "off") return;
      if (adsUnseen()) {
        log.warn("this site's ads can't be seen and this video may have them, filtering off");
        return turnOff("adsUnseen");
      }
      if (adPlaying(platform)) return adStarted();
      if (timing.kind === "ad") adOver();
      observe(gapMs > UNWATCHED_MS);
      readIfNeeded(framesStopped);
      if (video.seeking) return;
      const now = contentAt(playerNow());
      if (now === null) return;
      // Cleared before it's announced: what it sets off (a report saved, so filtering runs again) reads the time
      // too, and must not take the same jump twice.
      const from = jumpFrom;
      jumpFrom = null;
      lastContent = now;
      if (from !== null) onViewerJump?.(from, now);
    },

    stop: () => {
      placeMarks(null);
      clearTimeout(glanceTimer);
      video.removeEventListener("seeking", onSeeking);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("seeking", onViewerSeeking);
      video.removeEventListener("seeked", onViewerSeeked);
      video.removeEventListener("pause", glanceWhenPaused);
      if (current === self) current = null;
    },
  };
  current = self;
  return self;
};
