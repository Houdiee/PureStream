import { err, ok } from "neverthrow";
import { DISNEYPLUS_PLAYER, toMainWorld } from "../messaging";
import { createLogger } from "../logger";
import {
  type Platform,
  PlatformErr,
  type Timeline,
  defaults,
  defaultForceHover,
  oneAtATime,
  isTitleOnly,
  listingFromLine,
  titleFrom,
} from "./platform";

const log = createLogger("disneyplus");

// What the page's player says, in seconds of the content (ads left out).
type PlayerState = { position: number; length: number; ad: boolean };

// Injected into the page (the MAIN world) and serialized, so it can't import anything. <disney-web-player>
// keeps the player's state: its playhead and length are the content's own, ads left out (live: held at
// 737.667 s through a mid-roll, then went on from there), and `interstitials.currentSession` is set for as
// long as an ad plays (live). Its seek takes the content's time in ms (live: seek(725000) landed at 725.0 s).
export const disneyplusPlayerScript = (seekToMs: number | null): PlayerState | null => {
  const player = document.querySelector("disney-web-player") as any;
  const state = player?.stateStore?.getState?.();
  const timeline = state?.player?.core?.timeline?.timeline;
  if (typeof timeline?.playheadPositionMs !== "number" || !(timeline?.programDurationMs > 0)) return null;
  if (seekToMs !== null) player.mediaPlayer?.seek?.(seekToMs);
  return {
    position: timeline.playheadPositionMs / 1000,
    length: timeline.programDurationMs / 1000,
    ad: !!state.player.extensions?.interstitials?.currentSession,
  };
};

// The video's own time is no clock: it starts again at each seek and each ad, in the same source (live:
// 45.56 s → 20.07 s on a seek to 600 s). The playhead is, but it moves in steps of about 265 ms (live). So the
// time is the playhead's last new value plus how far the video has played since it was seen, and unknown
// (NaN, so nothing is filtered) from any jump of the video's time until the playhead moves again.
// Each tied to the video it was read for (its currentSrc), so a new video never uses the last one's.
type Anchor = { content: number; video: number; wall: number; src: string };
let anchor: Anchor | null = null;
let last: (PlayerState & { src: string }) | null = null;
// The constant time reads drive the refresh.
const ask = oneAtATime(log, "player lookup");
// Room for a frame or two either way before a change of the video's time counts as a jump.
const JUMP_SLACK_S = 0.3;
// Our own seek in flight: until it lands, the playhead still says where the video was (live: a skip from 161
// to 165 s read 161 again, was taken for a skip that hadn't happened and sent again every frame, so the video
// sat buffering). Its readings are ignored until one is near the target, or for at most SEEK_WAIT_MS.
let seekingTo: { target: number; wall: number } | null = null;
const LANDED_S = 1;
const SEEK_WAIT_MS = 5000;

const refresh = (video: HTMLVideoElement) => {
  const src = video.currentSrc;
  ask(
    () => toMainWorld(DISNEYPLUS_PLAYER, null),
    (state) => {
      if (
        seekingTo &&
        state &&
        (Math.abs(state.position - seekingTo.target) < LANDED_S || performance.now() - seekingTo.wall > SEEK_WAIT_MS)
      )
        seekingTo = null;
      const moved = state && (last?.src !== src || state.position !== last.position);
      // The playhead is read in the page a moment before the answer arrives and the video's time is read, so a new
      // reading can sit a little behind the estimate in plain playback. Taken, the time would step back and read as
      // a rewind; only a reading ahead, or a jump, re-anchors.
      const estimate = anchor?.src === src ? anchor.content + (video.currentTime - anchor.video) : null;
      const lagging = state && estimate !== null && state.position < estimate && estimate - state.position <= JUMP_SLACK_S;
      if (state && moved && !lagging && !seekingTo && !state.ad && !video.seeking)
        anchor = { content: state.position, video: video.currentTime, wall: performance.now(), src };
      if (!state || state.ad) anchor = null;
      last = state ? { ...state, src } : null;
    },
  );
};

// The player's last answer, if it was for this video.
const stateOf = (video: HTMLVideoElement) => (last?.src === video.currentSrc ? last : null);

const time: Timeline["time"] = (video) => {
  refresh(video);
  const state = stateOf(video);
  if (!anchor || anchor.src !== video.currentSrc || !state || state.ad || video.seeking) return Number.NaN;
  const played = video.currentTime - anchor.video;
  const playable = ((performance.now() - anchor.wall) / 1000) * video.playbackRate;
  if (played < -JUMP_SLACK_S || played > playable + JUMP_SLACK_S) {
    anchor = null;
    return Number.NaN;
  }
  return anchor.content + Math.max(0, played);
};

const length: Timeline["length"] = (video) => {
  refresh(video);
  const state = stateOf(video);
  return state ? ok(state.length) : err(PlatformErr.LengthNotFound());
};

const seek: Timeline["seek"] = (_video, target) => {
  anchor = null;
  seekingTo = { target, wall: performance.now() };
  void toMainWorld(DISNEYPLUS_PLAYER, Math.round(target * 1000)).orTee((cause) => log.error("seek message failed", { cause }));
};

// The player's parts sit in open shadow roots, several deep (live: <title-bug> inside <disney-web-player-ui>).
const deepQuery = (selector: string, root: ParentNode = document): Element | null => {
  const direct = root.querySelector(selector);
  if (direct) return direct;
  for (const el of root.querySelectorAll("*")) {
    const found = el.shadowRoot ? deepQuery(selector, el.shadowRoot) : null;
    if (found) return found;
  }
  return null;
};

// An episode's line under the title: "S1:E2 The Variant" (live).
const EPISODE = /^S(?<season>\d+):E(?<episode>\d+)\s*(?<episodeTitle>.*)$/;

export const disneyplus = {
  ...defaults,
  name: "disneyplus",
  timeline: { time, length, seek },
  ads: {
    kind: "detected",
    playing: () => last?.ad === true,
    contentClock: { kind: "player" },
  },
  // The title leaves with the controls (live), and comes back on a synthetic hover (live: on <pointer-actions>).
  forceHover: defaultForceHover,
  getListing: () => {
    const bug = deepQuery("title-bug")?.shadowRoot;
    const title = bug?.querySelector('[data-qa="title-bug.title"]') ?? null;
    // A movie's title button holds its title and nothing else; an episode's adds "S1:E2 …" (live).
    const movie = isTitleOnly(title, bug?.querySelector('[data-qa="title-bug.titleButton"]') ?? null);
    return listingFromLine(titleFrom(title), bug?.querySelector('[data-qa="title-bug.subtitle"]') ?? null, EPISODE, movie);
  },
} satisfies Platform;
