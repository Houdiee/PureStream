import type { Segment } from "../scenes/segment";
import type { SceneStore } from "../scenes/scene-store";
import { currentConfig, type Config } from "../config";
import { adPlaying, type Platform } from "../platforms/platform";
import { overlapsInTime, type Range, type ViewingContext } from "../model";
import { toast } from "../toast";
import { currentPanel, openSceneManager } from "../ui/overlay/panels";
import { createSceneToasts, noteFiltered, askAboutScene, askAboutSkip } from "./scene-toasts";
import { createSkipWatch } from "./skip-question";
import {
  afterRewind,
  answered,
  applicableOf,
  videoEffect,
  emptyTracking,
  endedScenes,
  letThrough,
  activeScenes,
  watched,
  type Cause,
  type Effect,
} from "./decide";
import { createLogger } from "../logger";
import { ACTIONS } from "./actions";
import { createContentTime } from "./content-time";
import type { OffReason } from "../session/session";

const log = createLogger("filtering");

interface FilteringOptions {
  video: HTMLVideoElement;
  platform: Platform;
  context: ViewingContext;
  scenes: SceneStore;
  // Filtering can't go on in this video (see OffReason); `replaces` is a toast for the news to take the place of.
  onOff: (reason: OffReason, replaces: string | null) => void;
}

type Filtering = {
  stop: () => void;
  setSuspended: (active: boolean) => void;
  setExempt: (key: string | null) => void;
  setDraft: (range: Range | null) => void;
  configChanged: () => void;
};

// The one video being filtered; outside callers reach it through the functions below.
let handle: Filtering | null = null;

export const stopFiltering = () => {
  handle?.stop();
  handle = null;
};

// On while the report panel is open, so filtering doesn't fight the scrubbing.
export const setFilteringSuspended = (on: boolean) => handle?.setSuspended(on);

// The scene open in the editor: its saved version gives way to the draft.
export const setFilteringExempt = (key: string | null) => handle?.setExempt(key);

// The editor's draft, filtered as it would be once saved.
export const setFilteringDraft = (range: Range | null) => handle?.setDraft(range);

// The settings changed: filter with them at once.
export const filteringConfigChanged = () => handle?.configChanged();

// In Picture-in-Picture, Blur and Blackout skip instead: they're filters on the video, which its window doesn't draw.
// Chromium says when it's in one (document.pictureInPictureElement); Firefox's own can't be seen from the page.
const asShown = (video: HTMLVideoElement, config: Config): Config =>
  document.pictureInPictureElement !== video
    ? config
    : {
        ...config,
        severities: Object.fromEntries(
          Object.entries(config.severities).map(([severity, setting]) => [
            severity,
            setting.action === "Blur" || setting.action === "Blackout" ? { ...setting, action: "Skip" } : setting,
          ]),
        ) as Config["severities"],
      };

const applyFilter = (video: HTMLVideoElement, filter: string) => {
  if (video.style.filter !== filter) video.style.filter = filter;
};

// A seek can be asynchronous, so the time lags the target. The timeout catches a dropped seek; it's
// above observed latency (a backward seek can take ~2s to re-buffer).
const SEEK_LANDED_EPSILON = 1;
const SEEK_PENDING_TIMEOUT_MS = 5000;
// A page that draws no frames (a covered window, a hidden tab) still runs timers: one stands in for the
// next frame, so filtering, muting above all, goes on (a hidden tab's run once a second).
const NO_FRAME_TICK_MS = 250;

// The shell around decide.ts: reads the video and the scene store, runs the decisions, and applies
// them to the video and the toasts.
export const startFiltering = ({ video, platform, context, scenes, onOff }: FilteringOptions) => {
  stopFiltering();
  log.info("startFiltering() called", {
    videoPaused: video.paused,
    segmentCount: scenes.segments().length,
    config: currentConfig(),
    context,
  });

  let suspended = false;
  let exemptKey: string | null = null;
  let draftSegment: Segment | null = null;
  let stopped = false;
  let cause: Cause = "playback";
  // What's known about each scene, replaced by every decision.
  let tracking = emptyTracking();
  // A scene toast's bar moves only while the video does: not paused, seeking or stalled for data.
  const sceneToasts = createSceneToasts({
    playing: () => !video.paused && !video.seeking && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA,
    rate: () => video.playbackRate,
  });

  // The content time just became known (read, or an ad over), always within a tick. That tick's pass
  // lands like a seek's: the scene there is announced, none is asked about.
  let becameKnown = false;
  // The skip question: asked unless the stretch is a scene already known, or something else has the viewer.
  const skips = createSkipWatch({
    ask: (skip) => askAboutSkip(skip, scenes),
    // `extending`: the question open is this skip's own.
    canAsk: (skip, extending) =>
      !stopped &&
      !suspended &&
      currentConfig().skipPromptsEnabled &&
      !adPlaying(platform) &&
      content.now() !== null &&
      currentPanel() === null &&
      (extending || !toast.questionOpen()) &&
      !scenes.rows().some((row) => overlapsInTime(row, { ...skip, severity: row.severity })),
  });
  const content = createContentTime({
    platform,
    video,
    onOff,
    onKnown: () => (becameKnown = true),
    // A jump with a panel open belongs to what the viewer is doing there (finding a scene to report or edit):
    // it ends any skip, so closing the panel soon after doesn't bring the question.
    onViewerJump: (from, to) => (currentPanel() ? skips.stop() : skips.jump(from, to)),
  });
  // Every decision is in the content's own time, which leaves ads out; null while it isn't known.
  const contentNow = () => content.now();

  const state = {
    // Our mute, with the volume it found: a player may zero it as the video mutes (live: Apple TV).
    mutedByExtension: null as { volume: number } | null,
    // The next tick: its frame, and the timer standing in for it.
    next: null as { frame: number; timer: ReturnType<typeof setTimeout> } | null,
    lastTime: contentNow() ?? NaN,
    // In the content's time, as every decision is.
    // `started`: a seek began after ours was sent, so the video's landing can be ours.
    // `unjudged`: the time went unknown on the way, so the seek isn't judged once it's back.
    pendingSeek: null as { target: number; issuedAt: number; skip: boolean; started: boolean; unjudged?: boolean } | null,
    // Until when a seek not ours is followed even while the video holds still to buffer.
    settleUntil: 0,
    failedSeek: null as { target: number; atPosition: number } | null,
    previousActive: undefined as string | undefined,
  };

  // "Stop" (or "Watch it"): the scene plays; its toast, if it has one, says so and stays.
  const letThroughScene = (segment: Segment) => {
    tracking = letThrough(tracking, [segment.key]);
    sceneToasts.notifyShowing(segment, contentNow() ?? state.lastTime);
  };
  const onAnswered = (segment: Segment) => {
    tracking = answered(tracking, segment.key);
  };

  const applyMute = (shouldMute: boolean) => {
    if (shouldMute && !video.muted) {
      state.mutedByExtension = { volume: video.volume };
      video.muted = true;
    } else if (!shouldMute && state.mutedByExtension) {
      const { volume } = state.mutedByExtension;
      state.mutedByExtension = null;
      video.muted = false;
      // Apple TV's player zeroes the volume when the video mutes, and leaves it there (live).
      if (video.volume === 0) video.volume = volume;
    }
  };

  const applyEffect = (next: Effect, active: Segment | undefined, direction: "forward" | "backward") => {
    if (next.kind === "clear") return applyFilter(video, "");
    if (next.kind === "filter") return applyFilter(video, next.filter);
    if (next.kind === "none" || !active) return;

    log.info(`skipping ${direction}`, { from: Math.round(contentNow() ?? NaN), to: Math.round(next.target) });
    // Black until the skip lands: a player shows the frame it's on while it seeks, and may finish its own
    // seek into the scene first (live: Netflix, 0.1–0.5 s). The pass after landing clears it.
    applyFilter(video, ACTIONS.Blackout.filter ?? "");
    // Silent too: the scene's sound plays on until the seek lands.
    applyMute(true);
    seekTo(next.target, true);
    if (!next.announce) return;
    sceneToasts.notifySkipped(
      active,
      () => {
        tracking = watched(
          tracking,
          next.chain.map((s) => s.key),
        );
        for (const s of next.chain) sceneToasts.notifyShowing(s, contentNow() ?? state.lastTime);
        // A pending seek lands as a forward pass, so this jump back isn't taken for a rewind.
        seekTo(next.chainStart, false);
      },
      () => openSceneManager({ platform, scenes, edit: active.key }),
    );
  };

  // A seek to a content time, checked as landed; a skip that doesn't land lets the scene play, so the
  // viewer is told.
  const seekTo = (target: number, skip: boolean) => {
    if (content.seek(target)) state.pendingSeek = { target, issuedAt: performance.now(), skip, started: false };
  };

  // Ticks run while the video plays, while our seek is checked, and after a seek not ours until its time
  // has come: a player can hold the video still while it buffers, and its time arrive a moment after the
  // seek (live: Netflix's, read from its player, decided only once playback resumed 0.4 s later).
  const ticking = () => !video.paused || state.pendingSeek !== null || performance.now() < state.settleUntil;

  // At most one tick is ever pending: whichever of its frame and its timer comes first runs it.
  const scheduleTick = () => {
    if (state.next) return;
    state.next = { frame: requestAnimationFrame(tick), timer: setTimeout(tick, NO_FRAME_TICK_MS) };
  };
  const cancelTick = () => {
    if (!state.next) return;
    cancelAnimationFrame(state.next.frame);
    clearTimeout(state.next.timer);
    state.next = null;
  };

  // Nothing applies while suspended (the report panel is open), during an ad, or while the content
  // time isn't known.
  const suspend = () => {
    applyFilter(video, "");
    applyMute(false);
    sceneToasts.closeAll();
    state.lastTime = contentNow() ?? NaN;
    if (ticking()) scheduleTick();
  };

  const tick = () => {
    cancelTick();
    if (stopped) return;
    try {
      // Ads, playback and the on-screen clock are followed even while suspended.
      content.update();
      if (stopped) return;
      const why: Cause = becameKnown ? "seek" : cause;
      becameKnown = false;

      if (suspended) {
        suspend();
        return;
      }

      // The time unknown during our seek: an ad, the site sending the video elsewhere (Prime Video plays a break
      // first, live), or a player that knows no time until its seek lands (Disney+, live). The seek isn't judged,
      // and the scene is decided again once the time is read; a skip stays black meanwhile, up to the timeout.
      const at = contentNow();
      const pending = state.pendingSeek;
      if (at === null && pending) {
        if (pending.skip && !adPlaying(platform) && performance.now() - pending.issuedAt <= SEEK_PENDING_TIMEOUT_MS) {
          state.pendingSeek = { ...pending, unjudged: true };
          scheduleTick();
          return;
        }
        state.pendingSeek = null;
      }
      if (state.pendingSeek && at !== null) {
        const { target, issuedAt, skip, started, unjudged } = state.pendingSeek;
        // The video done with our seek too: a player's time can read the target as soon as it's asked, and
        // the video land first from a seek of its own (live: Netflix runs one seek at a time).
        const landed = Math.abs(at - target) < SEEK_LANDED_EPSILON && started && !video.seeking;
        const waitedMs = performance.now() - issuedAt;
        const timedOut = waitedMs > SEEK_PENDING_TIMEOUT_MS;
        if (!landed && !timedOut && !unjudged) {
          // Polls even while paused: a seek can briefly report paused while it buffers.
          state.lastTime = at;
          scheduleTick();
          return;
        }
        if (!landed && !unjudged) {
          log.warn("seek correction timed out, giving up until the position changes", {
            target,
            waitedMs,
            contentTime: at,
          });
          // Once per skip, however often it's retried.
          if (skip && state.failedSeek?.target !== target) toast.error("Couldn't skip. This scene may still play");
        }
        state.failedSeek = landed || unjudged ? null : { target, atPosition: at };
        state.pendingSeek = null;
        // NaN never equals `now`, so the same-time early exit below can't swallow this pass.
        state.lastTime = NaN;
      }

      // Not known here (not read yet, an ad): nothing is filtered until it is.
      const now = contentNow();
      if (now === null) return suspend();

      // The time often holds across several frames.
      if (now === state.lastTime) {
        if (ticking()) scheduleTick();
        return;
      }

      // Read every pass, so a settings change (the Community reports toggle too) applies at once.
      const config = asShown(video, currentConfig());
      const direction = now < state.lastTime ? "backward" : "forward";
      if (direction === "backward")
        tracking = afterRewind(tracking, now, draftSegment ? [...scenes.segments(), draftSegment] : scenes.segments());
      const applicable = applicableOf(scenes.segments(), config, exemptKey, draftSegment);

      const pass = { now, cause: why, applicable, config };
      const current = activeScenes({ ...pass, tracking });
      tracking = current.tracking;
      for (const { segment, as } of current.toasts) {
        if (as === "filtered") sceneToasts.notifyActive(segment, now, () => letThroughScene(segment), why !== "change");
        else sceneToasts.notifyShowing(segment, now);
      }
      sceneToasts.closeLeft(new Set(current.toasts.map((t) => t.segment.key)), now);

      // A scene that ended hands its toast on: it becomes the question, or with no question to ask, a
      // short note with "Adjust".
      const over = endedScenes({ ...pass, tracking }, sceneToasts.ended(now));
      tracking = over.tracking;
      for (const next of over.toasts) {
        const id = sceneToasts.take(next.segment);
        if (!id) continue;
        if (next.then === "close") toast.close(id);
        else if (next.then === "ask") askAboutScene(next.segment, platform, scenes, onAnswered, id);
        else noteFiltered(next.segment, id, next.done, () => openSceneManager({ platform, scenes, edit: next.segment.key }));
      }
      if (over.askNew) askAboutScene(over.askNew, platform, scenes, onAnswered);

      const { active } = current;
      const result = videoEffect({ ...pass, tracking }, { active, direction, failedSeek: state.failedSeek });
      tracking = result.tracking;
      applyMute(result.mute);
      if (active && active.key !== state.previousActive) {
        log.info("segment activated", {
          start: active.start,
          end: active.end,
          severity: active.severity,
          action: config.severities[active.severity].action,
        });
      }
      applyEffect(result.effect, active, direction);
      state.previousActive = active?.key;

      state.lastTime = contentNow() ?? NaN;
      // Paused too while a seek is checked or followed (`ticking`), or it would never be decided.
      if (ticking()) scheduleTick();
    } catch (e) {
      log.error("tick() threw, filtering is now dead for this video", e);
      // Stopped for good, so the listeners still attached can't start it again or say so twice.
      stopped = true;
      // Filtering has silently stopped mid-session, so the viewer has to be told.
      toast.error("Filtering stopped working for this video. Refresh the page to restart it", { duration: null });
      throw e;
    }
  };

  // Runs a pass at once, replacing the pending tick rather than starting a second loop.
  const passNow = (why: Cause) => {
    cancelTick();
    cause = why;
    tick();
    cause = "playback";
  };
  const onSeeked = () => passNow("seek");
  // Someone else's seek, decided as it starts: one into a scene to skip goes straight on, aborting the
  // first, without a frame of the scene (when the time there is known at once).
  // A second seek while ours is still landing is someone else's (the viewer's): ours is dropped and the new
  // position decided like any other, so the picture isn't held black and no "Couldn't skip" follows.
  const onSeeking = () => {
    if (state.pendingSeek?.started) state.pendingSeek = null;
    else if (state.pendingSeek) state.pendingSeek = { ...state.pendingSeek, started: true };
    state.settleUntil = performance.now() + SEEK_PENDING_TIMEOUT_MS;
    if (!state.pendingSeek) passNow("seek");
  };
  // Passes stop with the video, so the bars are told it stopped (or went on, or changed speed).
  const syncBars = () => {
    const now = contentNow();
    if (now !== null) sceneToasts.sync(now);
  };
  const onPause = () => {
    if (!ticking()) cancelTick();
    syncBars();
  };

  video.addEventListener("play", scheduleTick);
  video.addEventListener("pause", onPause);
  // Decided again as it goes in or out of Picture-in-Picture.
  const onPictureInPicture = () => refresh();
  video.addEventListener("enterpictureinpicture", onPictureInPicture);
  video.addEventListener("leavepictureinpicture", onPictureInPicture);
  // "playing" also catches a player resuming after a seek stall without calling play().
  video.addEventListener("playing", scheduleTick);
  video.addEventListener("seeked", onSeeked);
  video.addEventListener("seeking", onSeeking);
  for (const type of ["playing", "waiting", "ratechange"]) video.addEventListener(type, syncBars);
  if (!video.paused) scheduleTick();

  // A change applies at once, even while paused: the loop only runs during playback, and a pass with
  // an unchanged time stops early.
  const refresh = () => {
    if (stopped) return;
    state.lastTime = NaN;
    passNow("change");
  };
  const unsubscribe = scenes.subscribe(refresh);

  handle = {
    stop: () => {
      log.info("stopping filtering");
      stopped = true;
      content.stop();
      skips.stop();
      cancelTick();
      applyFilter(video, "");
      applyMute(false);
      sceneToasts.closeAll();
      video.removeEventListener("play", scheduleTick);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("enterpictureinpicture", onPictureInPicture);
      video.removeEventListener("leavepictureinpicture", onPictureInPicture);
      video.removeEventListener("playing", scheduleTick);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("seeking", onSeeking);
      for (const type of ["playing", "waiting", "ratechange"]) video.removeEventListener(type, syncBars);
      unsubscribe();
    },

    setSuspended: (on) => {
      suspended = on;
      if (on) sceneToasts.closeAll();
      refresh();
    },

    setExempt: (key) => {
      exemptKey = key;
      refresh();
    },

    // Its own origin, so the draft is never asked about.
    setDraft: (range) => {
      draftSegment = range && { ...range, key: "draft", origin: "draft" };
      refresh();
    },

    configChanged: () => {
      // One question at a time: the one open is the skip question while it's asking.
      const { promptsEnabled, skipPromptsEnabled } = currentConfig();
      if (!skipPromptsEnabled) skips.close();
      if (!promptsEnabled && !skips.asking()) toast.closeQuestion();
      refresh();
    },
  };
};
