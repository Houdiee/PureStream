import { Result, type ResultAsync, ok, err } from "neverthrow";
import type { NetflixError } from "./netflix";
import { createLogger } from "../logger";
import { FORCE_HOVER, toMainWorld } from "../messaging";
import { parseJson } from "../io";
import type { Listing, PlatformName } from "../model";
import type { Rounding } from "../time";

const log = createLogger("platform");

export type Platform = {
  name: PlatformName;
  // Where the site is, when it isn't `<name>.com`.
  domain?: string;
  getVideoElement: () => Result<HTMLVideoElement, PlatformError>;
  // The player's own timeline, as one, so a site can't mix two. Its time leaves the ads out on every site but
  // Prime Video, whose on-screen clock corrects it.
  timeline: Timeline;
  // The site's ads, and once they can be seen, where the content's time comes from. Every site states it.
  ads: Ads;
  // For players that unmount (not just hide) their overlay (title, controls, clock) while not hovered:
  // synthesizes a hover so it mounts and can be read.
  forceHover?: (video: HTMLVideoElement) => void;
  // What's playing, as the site shows it. Only positive signals decide the kind (see readListing).
  getListing: () => Result<Listing, PlatformError>;
};

type Length = () => Result<number, PlatformError>;

export type Timeline = {
  time: (video: HTMLVideoElement) => number;
  length: (video: HTMLVideoElement) => Result<number, PlatformError>;
  // May be async; filtering waits for it to land.
  seek: (video: HTMLVideoElement, time: number) => void;
};

export type Ads =
  // No ad plays inside the content on any plan (anything before or after it is the timeline's to leave out).
  | { kind: "none" }
  // Plans with ads exist but nothing sees their ads yet. A stream no longer than the content
  // (`contentLength`, ads left out) has none and is filtered as usual; otherwise nothing is filtered,
  // since an unseen ad would shift every later time.
  | { kind: "undetected"; contentLength?: Length }
  // Seen while they play; the content clock says where the content's time comes from around them.
  | { kind: "detected"; playing: () => boolean; contentClock: ContentClock };

export type ContentClock =
  // Not checked live on an ad plan yet: the player's time is right only until the first ad, which
  // turns filtering off for the video.
  | { kind: "none" }
  // The player's own time leaves ads out (checked live): an ad only pauses filtering.
  | { kind: "player" }
  | OnScreenClock;

// The clock the player shows on screen, which leaves ads out (checked live). It's read when the video
// starts and after every ad and seek, with `forceHover` when the controls aren't up.
export type OnScreenClock = {
  kind: "onScreen";
  // The seconds shown right now, read live (only while the clock is on screen).
  read: () => Result<number, PlatformError>;
  // How the shown seconds are rounded (checked live).
  rounds: Rounding;
} & (
  | { counts: "up" }
  // Remaining time, which the content's length turns into elapsed time.
  | { counts: "down"; contentLength: Length }
);

// What reading a tick needs: which way the clock counts, and how it rounds.
export type ClockFormat = Pick<OnScreenClock, "counts" | "rounds">;

export const adPlaying = (platform: Platform) => platform.ads.kind === "detected" && platform.ads.playing();

// One page-world request at a time, for an adapter that asks its player on every read: a new one goes out once the
// last has answered and `everyMs` has passed, or after REQUEST_TIMEOUT_MS (a page promise that never settles mustn't
// freeze it for good). Only the latest request's answer is used: a stalled one that lands after a newer request would
// be stale. A failing `what` is logged once, and again when it answers.
const REQUEST_TIMEOUT_MS = 5000;
type Log = { info: (message: string, details?: object) => void; warn: (message: string, details?: object) => void };
export const oneAtATime = (log: Log, what: string, everyMs = 0) => {
  let latest = 0;
  let pendingSince: number | null = null;
  let askedAt = -Infinity;
  let failing = false;
  return <T>(request: () => ResultAsync<T, unknown>, use: (answer: T) => void) => {
    const now = performance.now();
    if ((pendingSince !== null && now - pendingSince < REQUEST_TIMEOUT_MS) || now - askedAt < everyMs) return;
    const mine = ++latest;
    pendingSince = askedAt = now;
    void request().match(
      (answer) => {
        if (failing) log.info(`${what} answers again`);
        failing = false;
        if (mine !== latest) return;
        pendingSince = null;
        use(answer);
      },
      (cause) => {
        if (!failing) log.warn(`${what} failed, will retry`, { cause });
        failing = true;
        if (mine === latest) pendingSince = null;
      },
    );
  };
};

// A site whose ads can't be seen, or that has none, has only the player's time.
export const contentClockOf = (platform: Platform): ContentClock =>
  platform.ads.kind === "detected" ? platform.ads.contentClock : { kind: "none" };

export type PlatformError = ReturnType<(typeof PlatformErr)[keyof typeof PlatformErr]> | NetflixError;
export const PlatformErr = {
  UnsupportedPlatform: (url: string) => ({ tag: "PlatformError::UnsupportedPlatform" as const, url }),
  TitleNotFound: () => ({ tag: "PlatformError::TitleNotFound" as const }),
  VideoNotFound: () => ({ tag: "PlatformError::VideoNotFound" as const }),
  LengthNotFound: () => ({ tag: "PlatformError::LengthNotFound" as const }),
  // Episode text the site shows but we can't parse: never taken for a movie.
  EpisodeUnreadable: (text: string) => ({ tag: "PlatformError::EpisodeUnreadable" as const, text }),
  // A title, but no positive sign of either kind.
  KindUnknown: () => ({ tag: "PlatformError::KindUnknown" as const }),
  // Positive signs of both kinds at once.
  KindConflict: () => ({ tag: "PlatformError::KindConflict" as const }),
  ClockNotFound: () => ({ tag: "PlatformError::ClockNotFound" as const }),
};

// Text that reads like an episode marker in any form we know ("S2 E3", "Season 2", "Ep. 3", "2:3").
const looksEpisodic = (text: string) => /\b(seasons?|episodes?|ep\.?|s\d+|e\d+)\b|\d+\s*[:x]\s*\d+/i.test(text);

// The rule for a listing read from the page (every adapter but Netflix, whose metadata names the kind): a show
// needs its season and episode, a movie the site's movie sign; both at once is a conflict, and episode text we
// can't parse is never a movie.
export const readListing = ({
  title,
  show,
  movie,
  episodeText,
}: {
  title: Result<string, PlatformError>;
  show: { season: number; episode: number; episodeTitle?: string } | null;
  movie: boolean;
  episodeText?: string;
}): Result<Listing, PlatformError> => {
  if (title.isErr()) return err(title.error);
  if (show && movie) return err(PlatformErr.KindConflict());
  if (show) return ok({ kind: "show", title: title.value, ...show });
  if (episodeText && looksEpisodic(episodeText)) return err(PlatformErr.EpisodeUnreadable(episodeText));
  if (movie) return ok({ kind: "movie", title: title.value });
  return err(PlatformErr.KindUnknown());
};

// "1:02:05", "23:15", "-23:15", "23:15 left" → seconds; the sign and any words are the caller's to know.
export const secondsFrom = (element: Element | null): Result<number, PlatformError> => {
  const parts = element?.textContent
    ?.match(/(\d+):(\d{2})(?::(\d{2}))?/)
    ?.slice(1)
    .filter((n) => n !== undefined)
    .map(Number);
  if (!parts) return err(PlatformErr.ClockNotFound());
  return ok(parts.reduce((total, n) => total * 60 + n, 0));
};

// The page's own data blocks (JSON-LD), each parsed, or null where it isn't JSON.
export const pageJsonLd = <T>() =>
  [...document.querySelectorAll('script[type="application/ld+json"]')].map(
    (script) => parseJson(script.textContent ?? "").unwrapOr(null) as T | null,
  );

export const titleFrom = (element: Element | null) => {
  const text = element?.textContent?.trim();
  return text ? ok(text) : err(PlatformErr.TitleNotFound());
};

// The overlay's movie sign: the block around the title, read live, holds the title and nothing else.
// An unnumbered special (an extra line under the show's name) or any other text is not a movie.
export const isTitleOnly = (title: Element | null, block: Element | null) => {
  const text = (element: Element) => element.textContent?.replace(/\s+/g, " ").trim() ?? "";
  return !!title && !!block && text(title) !== "" && text(block) === text(title);
};

// A player's title and the line beside it that shows the season and episode. `movie`: the site's
// positive movie signal, where one is known.
export const listingFromLine = (title: Result<string, PlatformError>, line: Element | null, pattern: RegExp, movie = false) => {
  const text = line?.textContent?.trim() || undefined;
  const groups = text?.match(pattern)?.groups;
  const season = groups?.season;
  const episode = groups?.episode;
  return readListing({
    title,
    show:
      season && episode
        ? { season: parseInt(season, 10), episode: parseInt(episode, 10), episodeTitle: groups.episodeTitle?.trim() || undefined }
        : null,
    movie,
    episodeText: text,
  });
};

const defaultVideoElement: Platform["getVideoElement"] = () => {
  const area = (video: HTMLVideoElement) => {
    const rect = video.getBoundingClientRect();
    return rect.width * rect.height;
  };

  // Only one on screen: Prime Video keeps another video above the page, out of sight, which was taken
  // for the player's while that was paused, and keeps its closed player's video at 0x0 (live).
  const onScreen = (video: HTMLVideoElement) => {
    const rect = video.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  };

  const videos = [...document.querySelectorAll<HTMLVideoElement>("video")].filter((v) => v.currentSrc);

  const shown = videos.filter(onScreen);
  if (shown.length === 0) return err(PlatformErr.VideoNotFound());
  const playing = shown.filter((v) => !v.paused);
  const candidates = playing.length > 0 ? playing : shown;

  const video = candidates.reduce((largest, v) => (area(v) > area(largest) ? v : largest));
  return ok(video);
};

const defaultSeek: Timeline["seek"] = (video, time) => {
  video.currentTime = time;
};

const defaultTime: Timeline["time"] = (video) => video.currentTime;

// Runs in the MAIN world (confirmed live: the same events dispatched from the content script do
// nothing). An event built in the isolated world isn't an `instanceof` the page's PointerEvent, and
// players that check this reject it. The caller sends the point to hover and how long to hold it.
export const forceHoverScript = ({ cx, cy, holdMs }: { cx: number; cy: number; holdMs: number }) => {
  const target = document.elementFromPoint(cx, cy);
  if (!target) return;

  const pointerOpts = (x: number, y: number): PointerEventInit => ({
    bubbles: true,
    composed: true,
    cancelable: true,
    view: window,
    clientX: x,
    clientY: y,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
  });
  const dispatchPointer = (type: string, x: number, y: number) => target.dispatchEvent(new PointerEvent(type, pointerOpts(x, y)));
  const dispatchMouse = (type: string, x: number, y: number, movementX = 0, movementY = 0) =>
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, view: window, clientX: x, clientY: y, movementX, movementY }),
    );

  dispatchPointer("pointerover", cx, cy);
  dispatchPointer("pointerenter", cx, cy);
  dispatchMouse("mouseover", cx, cy);
  dispatchMouse("mouseenter", cx, cy);
  // A move with zero movementX/Y is ignored by some hover logic, so nudge by a pixel.
  dispatchPointer("pointermove", cx + 1, cy);
  dispatchMouse("mousemove", cx + 1, cy, 1, 0);

  setTimeout(() => {
    dispatchPointer("pointerout", cx, cy);
    dispatchPointer("pointerleave", cx, cy);
    dispatchMouse("mouseout", cx, cy);
    dispatchMouse("mouseleave", cx, cy);
  }, holdMs);
};

// A fake hover shows the controls for at most a second, so it never lingers over the picture.
const HOVER_MS = 1000;

export const defaultForceHover: NonNullable<Platform["forceHover"]> = (video) => {
  const rect = video.getBoundingClientRect();
  const point = { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2, holdMs: HOVER_MS };
  log.info("sending FORCE_HOVER", point);
  void toMainWorld(FORCE_HOVER, point).orTee((cause) => log.error("FORCE_HOVER failed", { cause }));
};

const defaultLength: Timeline["length"] = (video) =>
  Number.isFinite(video.duration) ? ok(video.duration) : err(PlatformErr.LengthNotFound());

// What a platform with a plain <video> element uses unless it overrides it.
export const defaults = {
  getVideoElement: defaultVideoElement,
  timeline: { time: defaultTime, length: defaultLength, seek: defaultSeek },
} satisfies Partial<Platform>;
