import { err, ok } from "neverthrow";
import { HBOMAX_PLAYER, toMainWorld } from "../messaging";
import { createLogger } from "../logger";
import { type Platform, PlatformErr, type Timeline, defaults, oneAtATime, titleFrom, listingFromLine, isTitleOnly } from "./platform";

const log = createLogger("hbomax");

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

// "S1 E2:" beside the title; the episode title is a line of its own (live).
const EPISODE = /S(?<season>\d+)\s+E(?<episode>\d+)/;

// Injected into the page (the MAIN world) and serialized, so it can't import anything. The player is held
// by a component above the player's container (live: nine levels up), found by what it can do. Its seek
// and its playhead are the content's own time, ads left out (live: held at 1416.38 s through a 15 s ad,
// and seek(1405000) landed at 1405.000 s), and its UI follows only its own seeks (live: the clock froze
// after one set on the video).
export const hbomaxPlayerScript = (seekToMs: number | null): { streamMs: number; contentMs: number } | null => {
  const container = document.querySelector('[data-testid="playerContainer"]') as any;
  const key = container && Object.keys(container).find((k) => k.startsWith("__reactFiber$"));
  let fiber = key ? container[key] : null;
  for (let depth = 0; fiber && depth < 40; depth++, fiber = fiber.return) {
    for (let hook = fiber.memoizedState, i = 0; hook && typeof hook === "object" && "next" in hook && i < 40; hook = hook.next, i++) {
      const player = hook.memoizedState;
      if (!player || typeof player.seek !== "function" || !player._playbackEngineAdapter) continue;
      const adapter = player._playbackEngineAdapter;
      // It ignores seeks until its timeline is ready (live: a skip on opening mid-scene landed 5 s late), so
      // the time isn't given until then.
      if (!adapter._isEngineReady || !adapter._isTimelineReady) return null;
      if (seekToMs !== null) player.seek(seekToMs);
      const playhead = adapter._getCurrentPlayhead?.();
      const known = typeof playhead?.streamPlayheadMs === "number" && typeof playhead?.contentPlayheadMs === "number";
      return known ? { streamMs: playhead.streamPlayheadMs, contentMs: playhead.contentPlayheadMs } : null;
    }
  }
  return null;
};

const adShown = () => byTestId("ad")?.style.visibility === "visible";

// The ads before the playhead (the stream's time less the content's), from the player's last answer, for
// the video it was asked on. The player answers a request late, so the time is the video's own less this:
// right the moment a seek begins (live: read late, a rewind into a skipped scene showed for 60 ms). Within
// one source only an ad changes it, since a seek across a break swaps the source (live): unknown from an
// ad, or on another source, until the player answers again.
let offset: { src: string; seconds: number } | null = null;
// Twice a second: the offset only changes with an ad or a source, and each is checked as it reads.
const ask = oneAtATime(log, "player lookup", 500);

const refreshOffset = (video: HTMLVideoElement) => {
  const src = video.currentSrc;
  // An answer read during an ad carries part of it in its offset, even if it lands after the ad.
  const duringAd = adShown();
  ask(
    () => toMainWorld(HBOMAX_PLAYER, null),
    (head) => void (head && !duringAd && !adShown() && (offset = { src, seconds: (head.streamMs - head.contentMs) / 1000 })),
  );
};

// Unknown (NaN, so nothing is filtered) without an offset for this video.
const time: Timeline["time"] = (video) => {
  if (adShown()) offset = null;
  refreshOffset(video);
  return offset?.src === video.currentSrc ? video.currentTime - offset.seconds : Number.NaN;
};

// The seek bar's length is the content's, ads left out (live: 2981.74 s in a 3206.74 s stream).
const length: Timeline["length"] = () => {
  const max = Number(byTestId("player-ux-scrubber-position")?.getAttribute("aria-valuemax"));
  return max > 0 ? ok(max) : err(PlatformErr.LengthNotFound());
};

const seek: Timeline["seek"] = (_video, time) =>
  void toMainWorld(HBOMAX_PLAYER, time * 1000).orTee((cause) => log.error("seek message failed", { cause }));

// The overlay stays on the page while hidden (live): no hover needed to read the title.
export const hbomax = {
  ...defaults,
  name: "hbomax",
  timeline: { time, length, seek },
  ads: {
    kind: "detected",
    // Visible for the whole break; the "Ad" label leaves while it still plays (live: 30 s early).
    playing: adShown,
    contentClock: { kind: "player" },
  },
  getListing: () => {
    const title = byTestId("player-ux-asset-title");
    // A movie's block holds only its title (live).
    const movie = isTitleOnly(title, byTestId("content-metadata"));
    const episodeTitle = byTestId("player-ux-asset-subtitle")?.textContent?.trim();
    return listingFromLine(titleFrom(title), byTestId("player-ux-season-episode"), EPISODE, movie).map((listing) =>
      listing.kind === "show" && episodeTitle ? { ...listing, episodeTitle } : listing,
    );
  },
} satisfies Platform;
