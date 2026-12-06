import { ok, err, Result } from "neverthrow";
import { type Platform, PlatformErr, defaults, oneAtATime, type Timeline } from "./platform";
import type { Listing } from "../model";
import { createLogger } from "../logger";
import { NETFLIX_PLAYBACK_STATE, NETFLIX_SEEK, toMainWorld } from "../messaging";
import { readJson, request } from "../io";

const log = createLogger("netflix");

// Metadata request failures; everything else uses the generic PlatformError tags.
export type NetflixError =
  | { tag: "NetflixError::MetadataFetchFailed"; cause: unknown }
  | { tag: "NetflixError::MetadataRequestFailed"; status: number }
  | { tag: "NetflixError::MetadataUnparseable" };

const NetflixErr = {
  MetadataFetchFailed: (cause: unknown): NetflixError => ({ tag: "NetflixError::MetadataFetchFailed", cause }),
  MetadataRequestFailed: (status: number): NetflixError => ({ tag: "NetflixError::MetadataRequestFailed", status }),
  MetadataUnparseable: (): NetflixError => ({ tag: "NetflixError::MetadataUnparseable" }),
};

// What the metadata says is playing: a listing, or a show whose metadata lacks this episode.
type NetflixMetadata = Listing | { kind: "showWithoutEpisode"; title: string };

type CacheEntry<T> = { status: "pending" } | { status: "ready"; data: T } | { status: "error"; error: NetflixError };

const getMovieId = (): string | null => window.location.pathname.match(/\/watch\/(\d+)/)?.[1] ?? null;

const ensureCached = <T>(cache: Map<string, CacheEntry<T>>, load: (movieId: string) => void): CacheEntry<T> | null => {
  const movieId = getMovieId();
  if (!movieId) return null;

  const cached = cache.get(movieId);
  if (cached) return cached;

  cache.set(movieId, { status: "pending" });
  load(movieId);
  return { status: "pending" };
};

const metadataCache = new Map<string, CacheEntry<NetflixMetadata>>();

type NetflixMetadataEpisode = { id: number; seq: number; title: string };
type NetflixMetadataSeason = { seq: number; episodes: NetflixMetadataEpisode[] };
type NetflixMetadataResponse = {
  video?: {
    title?: string;
    type?: "show" | "movie";
    seasons?: NetflixMetadataSeason[];
  };
};

// Without materialize=true, requests to this endpoint were observed to hang forever.
const metadataUrl = (movieId: string) =>
  `https://www.netflix.com/nq/website/memberapi/release/metadata?movieid=${movieId}&languages=en-US&materialize=true`;

// The metadata's own type is the movie sign, this episode in its seasons the show sign. Without a
// title, or with neither sign, it's unparseable.
const parseMetadata = (movieId: string, { video }: NetflixMetadataResponse): Result<NetflixMetadata, NetflixError> => {
  const title = video?.title;
  if (!video || !title) return err(NetflixErr.MetadataUnparseable());
  if (video.type === "movie") return ok({ kind: "movie", title });

  for (const season of video.seasons ?? []) {
    const episode = season.episodes.find((e) => String(e.id) === movieId);
    if (episode) return ok({ kind: "show", title, season: season.seq, episode: episode.seq, episodeTitle: episode.title });
  }

  return video.type === "show" ? ok({ kind: "showWithoutEpisode", title }) : err(NetflixErr.MetadataUnparseable());
};

const METADATA_FETCH_TIMEOUT_MS = 10000;
// A network or HTTP failure may be transient: it's kept this long, then the next poll retries.
const METADATA_RETRY_MS = 10000;

// Without a timeout, a fetch that never settles leaves the cache stuck at "pending" forever.
const fetchMetadata = (movieId: string) =>
  request(metadataUrl(movieId), { credentials: "include", signal: AbortSignal.timeout(METADATA_FETCH_TIMEOUT_MS) })
    .mapErr(NetflixErr.MetadataFetchFailed)
    .andThrough((response) => (response.ok ? ok() : err(NetflixErr.MetadataRequestFailed(response.status))))
    // A stale login gets an HTML redirect, which json() rejects.
    .andThen((response) => readJson<NetflixMetadataResponse>(response).mapErr(NetflixErr.MetadataUnparseable))
    .andThen((body) => parseMetadata(movieId, body));

const failMetadata = (movieId: string, error: NetflixError) => {
  metadataCache.set(movieId, { status: "error", error });
  if (error.tag !== "NetflixError::MetadataUnparseable") setTimeout(() => metadataCache.delete(movieId), METADATA_RETRY_MS);
};

// Never log the raw response: it carries account viewing data, and logs get exported.
const loadMetadata = (movieId: string) => {
  log.info("fetching title metadata", { movieId });
  void fetchMetadata(movieId)
    .andTee((parsed) => log.info("title metadata resolved", { movieId, parsed }))
    .orTee((error) => log.error("metadata lookup failed", { movieId, error }))
    .match(
      (parsed) => void metadataCache.set(movieId, { status: "ready", data: parsed }),
      (error) => failMetadata(movieId, error),
    );
};

const ensureMetadata = () => ensureCached(metadataCache, loadMetadata);

const getListing: Platform["getListing"] = () => {
  const entry = ensureMetadata();
  if (entry?.status === "error") return err(entry.error);
  if (entry?.status !== "ready") return err(PlatformErr.TitleNotFound());
  const metadata = entry.data;
  return metadata.kind === "showWithoutEpisode" ? err(PlatformErr.EpisodeUnreadable(metadata.title)) : ok(metadata);
};

// Netflix's player keeps the content's own time, length and seek, ads left out: its time is the
// progress bar's, held still through an ad (live: 380.3 s through a 15 s ad, then on from there, while
// the player's playback time and the video's ran 17 s ahead), and its seek takes the same time (live:
// seek(450000) landed at 450.3 s). A seek that doesn't land is told by filtering.
const seek: Timeline["seek"] = (_video, time) =>
  void toMainWorld(NETFLIX_SEEK, time * 1000).orTee((cause) => log.error("seek message failed", { cause }));

// Injected into the page (the MAIN world) and serialized, so they can't import anything.
export const netflixSeekScript = (timeMs: number) => {
  const netflix = (window as any).netflix;
  const videoPlayerApi = netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
  const sessionId = videoPlayerApi?.getAllPlayerSessionIds?.()[0];
  if (sessionId == null) return;
  videoPlayerApi.getVideoPlayerBySessionId(sessionId)?.seek(timeMs);
};

export const netflixPlaybackStateScript = (): { positionMs: number | null; durationMs: number | null } => {
  const netflix = (window as any).netflix;
  const videoPlayerApi = netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
  const sessionId = videoPlayerApi?.getAllPlayerSessionIds?.()[0];
  if (sessionId == null) return { positionMs: null, durationMs: null };
  const player = videoPlayerApi.getVideoPlayerBySessionId(sessionId);
  const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  return { positionMs: finite(videoPlayerApi.getCurrentTimeBySessionId?.(sessionId)), durationMs: finite(player?.getDuration?.()) };
};

// The player's last answer, for the video it was asked on. Until it answers for this one (at the start, the
// next episode) the time is unknown (NaN, so nothing is filtered), never the video's own, which counts the
// ads (live: 17 s ahead after a 15 s ad).
let state: { src: string; position: number | null; duration: number | null } | null = null;
// The constant time and length reads drive the refresh.
const ask = oneAtATime(log, "playback state lookup");

const refreshPlaybackState = (video: HTMLVideoElement) => {
  const src = video.currentSrc;
  ask(
    () => toMainWorld(NETFLIX_PLAYBACK_STATE),
    (answer) => {
      const last = state?.src === src ? state : null;
      state = {
        src,
        position: answer?.positionMs != null ? answer.positionMs / 1000 : (last?.position ?? null),
        duration: answer?.durationMs != null ? answer.durationMs / 1000 : (last?.duration ?? null),
      };
    },
  );
};

const answered = (video: HTMLVideoElement) => (state?.src === video.currentSrc ? state : null);

const time: Timeline["time"] = (video) => {
  refreshPlaybackState(video);
  return answered(video)?.position ?? Number.NaN;
};

// Usually not ready just after the video appears: the next read asks again.
const length: Timeline["length"] = (video) => {
  refreshPlaybackState(video);
  const duration = answered(video)?.duration ?? null;
  return duration !== null && duration > 0 ? ok(duration) : err(PlatformErr.LengthNotFound());
};

export const netflix = {
  ...defaults,
  name: "netflix",
  timeline: { time, length, seek },
  ads: {
    kind: "detected",
    playing: () => document.querySelector('[data-uia="ads-info-container"]') !== null,
    contentClock: { kind: "player" },
  },
  getListing,
} satisfies Platform;
