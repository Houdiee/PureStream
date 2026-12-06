import { err, ok } from "neverthrow";
import { APPLETV_STREAM, toMainWorld } from "../messaging";
import { createLogger } from "../logger";
import { type Platform, PlatformErr, type Timeline, defaults, isTitleOnly, listingFromLine, oneAtATime, titleFrom } from "./platform";

const log = createLogger("appletv");

// Where the movie or episode sits in the stream, in the video's seconds.
type StreamLayout = { item: string; preRoll: number; length: number; midRolls: number };

// Injected into the page (the MAIN world) and serialized, so it can't import anything. The player's item
// describes its stream (live): a pre-roll (a sting, then promos: 36, 42 and 106 s on three titles),
// the movie or episode (`feature.duration`), then promos (post-roll). No mid-roll was seen (`mid-roll.count`
// 0 on all three).
export const appletvStreamScript = (): StreamLayout | null => {
  const item = (window as any).MusicKit?.getInstance?.()?.nowPlayingItem;
  const meta = item?.hlsMetadata;
  const preRoll = Number(meta?.["pre-roll.duration"] ?? 0);
  const length = Number(meta?.["feature.duration"]);
  if (!item?.id || !(length > 0) || !(preRoll >= 0)) return null;
  return { item: String(item.id), preRoll, length, midRolls: Number(meta["mid-roll.count"] ?? 0) };
};

// The video's time counts the pre-roll, as the player's own clock does (live: 0:34 elapsed and 1:48:57 left
// adding up to the whole video): the content's time is the video's less the pre-roll, which differs by title
// and plan. Read again every second and checked against the video it was read for, so a new episode never
// uses the last one's.
let layout: (StreamLayout & { src: string }) | null = null;
const ask = oneAtATime(log, "stream lookup", 1000);

const refresh = (video: HTMLVideoElement) => {
  const src = video.currentSrc;
  ask(
    () => toMainWorld(APPLETV_STREAM),
    (read) => {
      if (read && read.midRolls > 0 && layout?.item !== read.item) log.warn("a mid-roll: nothing is filtered in this video", read);
      layout = read ? { ...read, src } : null;
    },
  );
};

// The layout of the video playing, if known. A mid-roll's format was never seen, so a stream with one has no
// time: nothing in it is filtered.
const current = (video: HTMLVideoElement) => {
  refresh(video);
  return layout && layout.src === video.currentSrc && layout.midRolls === 0 ? layout : null;
};

// Inside the pre-roll or the promos after: no content time.
const outside = (at: number, l: StreamLayout) => at < 0 || at >= l.length;

const time: Timeline["time"] = (video) => {
  const l = current(video);
  const at = l ? video.currentTime - l.preRoll : Number.NaN;
  return l && !outside(at, l) ? at : Number.NaN;
};

const length: Timeline["length"] = (video) => {
  const l = current(video);
  return l ? ok(l.length) : err(PlatformErr.LengthNotFound());
};

// A seek set on the video lands and plays on, both ways (live).
const seek: Timeline["seek"] = (video, target) => {
  const l = current(video);
  if (l) video.currentTime = l.preRoll + target;
};

// "S1, E1 · Lazarus, Come Forth!" under the show's name (live).
const EPISODE = /S(?<season>\d+),\s*E(?<episode>\d+)(?:\s*·\s*(?<episodeTitle>.+))?/;

// The player opens over the show's, episode's or movie's page; its title and episode line are on the page even
// while its controls are hidden (live).
export const appletv = {
  ...defaults,
  name: "appletv",
  domain: "tv.apple.com",
  timeline: { time, length, seek },
  // No ad inside a movie or episode, even on the ad plan (live): what comes before and after is Apple's sting and
  // promos, which the timeline leaves out (no time there, so nothing is filtered, and no ad is announced).
  ads: { kind: "none" },
  getListing: () => {
    const title = document.querySelector('[data-testid="player-metadata-title"]');
    // A movie's metadata block holds its title and nothing else; an episode's adds its line (live).
    const movie = isTitleOnly(title, title?.closest(".video-metadata") ?? null);
    return listingFromLine(titleFrom(title), document.querySelector('[data-testid="playback-view"] .subtitle-text'), EPISODE, movie);
  },
} satisfies Platform;
