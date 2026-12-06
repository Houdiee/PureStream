import { err, ok } from "neverthrow";
import { PARAMOUNTPLUS_PLAYER, toMainWorld } from "../messaging";
import { createLogger } from "../logger";
import { type Platform, PlatformErr, type Timeline, defaults, oneAtATime, pageJsonLd, readListing } from "./platform";

const log = createLogger("paramountplus");

// The video's own time spans the breaks stitched into it (seconds, `start` to `end`).
export type Stream = { breaks: { start: number; end: number }[]; length: number };

// Injected into the page (the MAIN world) and serialized, so it can't import anything. The page's player
// (AVIA) lists its breaks where they sit in the video, and its seek takes the content's time (live: seek(1000)
// played the break before it first, then landed at 1000). The content's length is 0 until the breaks are in
// (live: about 2 s after it's ready).
export const paramountplusPlayerScript = async (seekTo: number | null): Promise<Stream | null> => {
  const avia = (window as any).avia;
  const id = avia?.getVideoPlayerIds?.()[0];
  if (!id) return null;
  const player = await avia.retrieveVideoPlayer(id);
  if (!player?.isReady) return null;
  if (seekTo !== null) player.seek(seekTo).catch((error: unknown) => console.log("[PureStream] seek failed", error));
  const breaks = player.getAdBreakTimes().map((b: any) => ({ start: b.streamTimeStart, end: b.streamTimeEnd }));
  return { breaks, length: player.contentDuration };
};

// Known only when the player's breaks and the content make up the whole video (live: to the millisecond),
// which leaves no ad unlisted.
export const accountsFor = (stream: Stream, duration: number) =>
  stream.length > 0 && Math.abs(duration - stream.length - stream.breaks.reduce((sum, b) => sum + b.end - b.start, 0)) < 0.05;

// The content's time at a point in the video: less every break before it; none inside one.
export const contentTimeAt = (stream: Stream, videoTime: number) => {
  let ads = 0;
  for (const b of stream.breaks) {
    if (videoTime >= b.end) ads += b.end - b.start;
    else if (videoTime >= b.start) return Number.NaN;
  }
  return videoTime - ads;
};

// The player's last answer, for the video it was asked on: each load stitches other ads in (live).
let stream: (Stream & { src: string }) | null = null;
// Twice a second: the breaks only change with a new load, kept by the video's source.
const ask = oneAtATime(log, "player lookup", 500);

const refresh = (video: HTMLVideoElement) => {
  const src = video.currentSrc;
  ask(
    () => toMainWorld(PARAMOUNTPLUS_PLAYER, null),
    (answer) => void (stream = answer && accountsFor(answer, video.duration) ? { ...answer, src } : null),
  );
};

const known = (video: HTMLVideoElement) => {
  refresh(video);
  return stream?.src === video.currentSrc ? stream : null;
};

// From the video's own time, so a seek is known the moment it begins. Unknown (NaN, so nothing is filtered)
// until the player answers for this video.
const time: Timeline["time"] = (video) => {
  const now = known(video);
  return now ? contentTimeAt(now, video.currentTime) : Number.NaN;
};

const length: Timeline["length"] = (video) => {
  const now = known(video);
  return now ? ok(now.length) : err(PlatformErr.LengthNotFound());
};

const seek: Timeline["seek"] = (_video, time) =>
  void toMainWorld(PARAMOUNTPLUS_PLAYER, time).orTee((cause) => log.error("seek message failed", { cause }));

// The page's own data (JSON-LD, live): an episode's `TVEpisode` (its show, season and number as text) or a
// movie's `Movie`. The player's title block is empty while its controls are hidden (live).
type PageData = {
  "@type"?: string;
  "@id"?: string;
  name?: string;
  episodeNumber?: string;
  partOfSeason?: { seasonNumber?: string };
  partOfSeries?: { name?: string };
  mainEntityOfPage?: { "@id"?: string };
};

const whole = (text?: string) => (text !== undefined && /^\d+$/.test(text) ? parseInt(text, 10) : null);
const videoId = (url: string) => url.match(/\/video\/([^/?#]+)/)?.[1];

// Only this video's: an episode names it in `@id`, a movie in its page's address (live).
const pageData = () => {
  const here = videoId(location.pathname);
  return pageJsonLd<PageData>().find(
    (data) => !!here && (data?.["@id"] === here || videoId(data?.mainEntityOfPage?.["@id"] ?? "") === here),
  );
};

export const paramountplus = {
  ...defaults,
  name: "paramountplus",
  timeline: { time, length, seek },
  ads: {
    kind: "detected",
    // Up for the whole break (live: through a 110 s pre-roll, gone 0.24 s after it); it comes about a second
    // after the video enters one, where the time is unknown anyway.
    playing: () => !!document.querySelector(".ad-info-manager.show"),
    contentClock: { kind: "player" },
  },
  getListing: () => {
    const data = pageData();
    const episode = data?.["@type"] === "TVEpisode";
    const title = (episode ? data.partOfSeries?.name : data?.name)?.trim();
    if (!title) return err(PlatformErr.TitleNotFound());
    const season = whole(data?.partOfSeason?.seasonNumber);
    const number = whole(data?.episodeNumber);
    return readListing({
      title: ok(title),
      show:
        episode && season !== null && number !== null ? { season, episode: number, episodeTitle: data.name?.trim() || undefined } : null,
      movie: data?.["@type"] === "Movie",
    });
  },
} satisfies Platform;
