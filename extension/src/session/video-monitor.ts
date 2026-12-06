import { Result } from "neverthrow";
import type { Platform, PlatformError } from "../platforms/platform";
import type { Listing } from "../model";
import { createLogger } from "../logger";
import { sameListing } from "./listing-rules";

const log = createLogger("monitor");

// Quick polls until filtering starts, so it starts sooner; then once a second.
const STARTUP_POLL_MS = 250;
const POLL_MS = 1000;
// At most one hover a second, each holding the controls up for a second.
const HOVER_INTERVAL_MS = 1000;
// Shorter ones are trailers or ads.
const MIN_VIDEO_LENGTH_S = 60 * 3;
// A source swapped in this close to the last one's length is the same video.
const SAME_LENGTH_S = 0.01;

export interface VideoTick {
  video: HTMLVideoElement;
  isNewVideo: boolean;
  // What the site shows right now, read live.
  listing: Result<Listing, PlatformError>;
}

interface MonitorVideoOptions {
  platform: Platform;
  onVideo: (tick: VideoTick) => void | Promise<void>;
  // `replaced`: by a new video that couldn't be measured yet, rather than gone.
  onLost: (replaced: boolean) => void;
  // Filtering has started (or failed): poll at the normal pace.
  settled: () => boolean;
  // Turned off: no video is followed.
  enabled: () => boolean;
}

export const monitorVideo = ({ platform, onVideo, onLost, settled, enabled }: MonitorVideoOptions) => {
  let currentVideo: HTMLVideoElement | null = null;
  let lastSrc = "";
  // The stream's length, and the listing read, at the last check.
  let lastDuration = Number.NaN;
  let lastListing: Listing | null = null;
  // Hover only until the overlay has been seen once for this video, then never again.
  let overlaySeen = false;
  let lastHoverAt = 0;
  // A short video (a trailer, an ad) is logged once, not every poll.
  let ignoredSrc: string | null = null;

  const forgetVideo = (replaced = false) => {
    if (!currentVideo) return;
    log.info("video lost, tearing down", { previousSrc: lastSrc });
    currentVideo = null;
    lastSrc = "";
    lastDuration = Number.NaN;
    lastListing = null;
    overlaySeen = false;
    onLost(replaced);
  };

  const check = async () => {
    if (!enabled()) return forgetVideo();
    const videoResult = platform.getVideoElement();
    if (videoResult.isErr()) {
      // Between two sources the element has none (live: HBO Max, for a few ms), so no video is found: the next
      // check decides.
      if (currentVideo?.isConnected && !currentVideo.currentSrc) return;
      if (currentVideo) {
        log.warn("lost track of the video element", videoResult.error);
        forgetVideo();
      }
      return;
    }
    const video = videoResult.value;
    // The same element taking a source exactly as long as the last, still showing the same listing, is the same
    // video (live: HBO Max swaps it on a seek across a break, its length the same to the microsecond). Length
    // alone isn't enough (live: two Netflix episodes started at the same length).
    if (video === currentVideo && video.currentSrc !== lastSrc && Math.abs(video.duration - lastDuration) < SAME_LENGTH_S) {
      const now = platform.getListing();
      if (lastListing && now.isOk() && sameListing(now.value, lastListing)) {
        log.info("the same video on a new source", { src: video.currentSrc });
        lastSrc = video.currentSrc;
      }
    }
    const isNewVideo = video !== currentVideo || video.currentSrc !== lastSrc;

    if (isNewVideo) {
      // A short video is ignored even when it replaces the current one, whose session then ends (live: Prime
      // Video's show page plays a trailer once its player closes).
      const length = platform.timeline.length(video);
      if (length.isErr() || length.value < MIN_VIDEO_LENGTH_S) {
        forgetVideo(true);
        if (ignoredSrc === video.currentSrc) return;
        ignoredSrc = video.currentSrc;
        log.info("video length unknown or too short, ignoring (likely a trailer/ad)", {
          length: length.isOk() ? length.value : length.error,
          src: video.currentSrc,
        });
        return;
      }
      log.info("new video identified", { src: video.currentSrc });
      currentVideo = video;
      lastSrc = video.currentSrc;
      lastListing = null;
      overlaySeen = false;
    }

    const listing = platform.getListing();
    if (listing.isOk() || listing.error.tag !== "PlatformError::TitleNotFound") {
      overlaySeen = true;
    } else if (platform.forceHover && !overlaySeen && performance.now() - lastHoverAt >= HOVER_INTERVAL_MS) {
      lastHoverAt = performance.now();
      log.info("forcing hover to reveal the player's overlay");
      platform.forceHover(video);
    }
    lastDuration = video.duration;
    if (listing.isOk()) lastListing = listing.value;
    await onVideo({ video, isNewVideo, listing });
  };

  // One check at a time: onVideo awaits mounting and network calls.
  let stopped = false;
  let checking = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loop = async () => {
    checking = true;
    try {
      await check();
    } finally {
      checking = false;
      if (!stopped) timer = setTimeout(loop, settled() ? POLL_MS : STARTUP_POLL_MS);
    }
  };
  void loop();

  return {
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
    // Turned on or off: acted on at once, not at the next poll (back on before it, nothing was filtered
    // for the rest of the video). Letting go of the video needn't wait for a check under way.
    recheck: () => {
      if (stopped) return;
      if (!enabled()) return forgetVideo();
      if (checking) return;
      clearTimeout(timer);
      void loop();
    },
  };
};
