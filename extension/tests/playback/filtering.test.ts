// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { err, ok } from "neverthrow";
import { startFiltering, stopFiltering } from "../../src/playback/filtering";
import { PlatformErr, type ContentClock, type Platform } from "../../src/platforms/platform";
import type { SceneStore } from "../../src/scenes/scene-store";
import type { Segment } from "../../src/scenes/segment";

const toast = vi.hoisted(() => ({
  warn: vi.fn(() => "ad-toast"),
  info: vi.fn(() => "scene-toast"),
  error: vi.fn(),
  close: vi.fn(),
  update: vi.fn(),
  become: vi.fn(),
  closeQuestion: vi.fn(),
}));
vi.mock("../../src/toast", () => ({ toast, LAST_CHANCE_MS: 8000, STANDARD_MS: 4000 }));
vi.mock("../../src/ui/overlay/panels", () => ({ openSceneManager: vi.fn(), currentPanel: () => null }));
const setting = vi.hoisted(() => ({ action: "Blur" }));
vi.mock("../../src/config", () => ({
  currentConfig: () => ({
    severities: { 1: { ...setting, mute: false }, 2: { ...setting, mute: false }, 3: { ...setting, mute: false } },
    enabled: true,
    promptsEnabled: false,
    skipPromptsEnabled: false,
    communityReportsEnabled: true,
  }),
}));

// A scene from 10 s to 20 s into the content.
const scene: Segment = { key: "c0", start: 10, end: 20, severity: 2, origin: "community" };
const scenes = { segments: () => [scene], subscribe: () => () => {} } as unknown as SceneStore;
const context = { platform: "primevideo", kind: "movie", title: "Movie" } as const;

// A player 30 s of ads ahead of the content, whose clock shows the content's elapsed time while its controls are up.
let player: number;
let ad: boolean;
let controlsUp: boolean;
const video = Object.assign(new EventTarget(), { paused: false, seeking: false, muted: false, playbackRate: 1, style: { filter: "" } });
const clock: ContentClock = {
  kind: "onScreen",
  counts: "up",
  rounds: "down",
  read: () => (controlsUp ? ok(Math.floor(player - 30)) : err(PlatformErr.ClockNotFound())),
};
const platformWith = (contentClock: ContentClock) =>
  ({
    ads: { kind: "detected", playing: () => ad, contentClock },
    timeline: { time: () => player, length: () => ok(2430), seek: vi.fn() },
    forceHover: vi.fn(),
  }) as unknown as Platform;
const onOff = vi.fn();
const start = (platform: Platform) => startFiltering({ video: video as unknown as HTMLVideoElement, platform, context, scenes, onOff });

const frames = (seconds: number) => {
  for (let t = 0; t < seconds; t += 0.016) {
    player += 0.016;
    vi.advanceTimersToNextFrame();
  }
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  vi.clearAllMocks();
  player = 40;
  ad = false;
  controlsUp = true;
  video.paused = false;
  video.seeking = false;
  video.style.filter = "";
  setting.action = "Blur";
});
afterEach(() => {
  stopFiltering();
  vi.useRealTimers();
  // Even when a test failed: a stubbed requestAnimationFrame would leak into the next.
  vi.restoreAllMocks();
});

describe("filtering on the content's time", () => {
  it("filters nothing until the clock is read, then times scenes on the content", () => {
    start(platformWith(clock));
    frames(0.5);
    expect(video.style.filter).toBe("");
    frames(0.7);
    expect(video.style.filter).toBe("blur(3.5vh)");
  });

  it("announces a skip when the clock is read inside a scene, with one frame loop still", () => {
    setting.action = "Skip";
    player = 41.5;
    start(platformWith(clock));
    frames(0.7);
    expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/^Skipped /), expect.anything());
    // One tick pending: its frame and the timer standing in for it.
    expect(vi.getTimerCount()).toBe(2);
  });

  it("says once when a skip doesn't land, however often it's retried", () => {
    setting.action = "Skip";
    player = 41.5;
    start(platformWith(clock));
    frames(12);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith("Couldn't skip. This scene may still play");
  });

  it("doesn't judge a skip the site sends elsewhere (Prime Video plays a break first)", () => {
    setting.action = "Skip";
    player = 41.5;
    const platform = platformWith(clock);
    platform.timeline.seek = () => {
      player = 900;
      video.dispatchEvent(new Event("seeking"));
    };
    start(platform);
    frames(7);
    expect(player).toBeGreaterThan(900);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("redirects a seek into a skipped scene as it starts, when the time there is known", () => {
    setting.action = "Skip";
    player = 35;
    const platform = platformWith(clock);
    // A seek that fires its events a moment later, as a video's do.
    const seek = vi.fn((_video: unknown, time: number) => {
      player = time;
      setTimeout(() => {
        video.dispatchEvent(new Event("seeking"));
        video.dispatchEvent(new Event("seeked"));
      }, 0);
    });
    platform.timeline.seek = seek;
    start(platform);
    // Read at 5 s, skipped from 10 s to 20 s, played on to 21 s.
    frames(6.5);
    expect(seek.mock.calls[0]?.[1]).toBeCloseTo(50.05, 1);
    // A rewind into the scene, at 15 s: straight to 5 s before it.
    player = 45;
    video.dispatchEvent(new Event("seeking"));
    expect(seek).toHaveBeenCalledTimes(2);
    expect(seek.mock.lastCall?.[1]).toBeCloseTo(35, 1);
  });

  it("blacks the picture out while a skip's seek is on its way, and clears it once it lands", () => {
    setting.action = "Skip";
    player = 9;
    const platform = platformWith({ kind: "player" });
    const seek = vi.fn();
    platform.timeline.seek = seek;
    start(platform);
    frames(1.2);
    expect(seek).toHaveBeenCalledWith(video, 20.05);
    expect(video.style.filter).toBe("brightness(0)");
    // The time reads the target as soon as it's asked, while the video first finishes a seek of its own
    // (Netflix, live): still black.
    player = 20.05;
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(video.style.filter).toBe("brightness(0)");
    // Then our seek runs: black until it lands.
    video.seeking = true;
    video.dispatchEvent(new Event("seeking"));
    vi.advanceTimersToNextFrame();
    expect(video.style.filter).toBe("brightness(0)");
    video.seeking = false;
    video.dispatchEvent(new Event("seeked"));
    expect(video.style.filter).toBe("");
  });

  it("keeps a skip black while the player knows no time until its seek lands (Disney+, live)", () => {
    setting.action = "Skip";
    player = 9;
    const platform = platformWith({ kind: "player" });
    let seeking = false;
    platform.timeline.time = () => (seeking ? Number.NaN : player);
    platform.timeline.seek = vi.fn(() => void (seeking = true));
    start(platform);
    frames(1.2);
    expect(platform.timeline.seek).toHaveBeenCalled();
    for (let i = 0; i < 20; i++) vi.advanceTimersToNextFrame();
    // Black and silent while it's on its way.
    expect(video.style.filter).toBe("brightness(0)");
    expect(video.muted).toBe(true);
    // Landed past the scene: the time is back, and the picture with it.
    player = 20.05;
    seeking = false;
    vi.advanceTimersToNextFrame();
    expect(video.style.filter).toBe("");
    expect(video.muted).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("skips a blurred scene once the video is in Picture-in-Picture, whose window doesn't draw the blur", () => {
    player = 9;
    const platform = platformWith({ kind: "player" });
    const seek = vi.fn();
    platform.timeline.seek = seek;
    start(platform);
    frames(1.5);
    expect(video.style.filter).toBe("blur(3.5vh)");
    Object.defineProperty(document, "pictureInPictureElement", { value: video, configurable: true });
    try {
      video.dispatchEvent(new Event("enterpictureinpicture"));
      vi.advanceTimersToNextFrame();
      expect(seek).toHaveBeenCalledWith(video, 20.05);
    } finally {
      Reflect.deleteProperty(document, "pictureInPictureElement");
    }
  });

  it("decides a seek once its time comes, while the video still holds to buffer (Netflix, live)", () => {
    setting.action = "Skip";
    player = 25;
    const platform = platformWith({ kind: "player" });
    const seek = vi.fn();
    platform.timeline.seek = seek;
    start(platform);
    frames(0.5);
    // A rewind into the scene: the video holds still, and its time comes a few frames later.
    video.paused = true;
    video.dispatchEvent(new Event("pause"));
    video.dispatchEvent(new Event("seeking"));
    vi.advanceTimersToNextFrame();
    player = 15;
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(seek).toHaveBeenCalledWith(video, 5);
  });

  it("clears the filter through an ad, and filters again once the clock is read after it", () => {
    start(platformWith(clock));
    frames(1.2);
    ad = true;
    frames(0.1);
    expect(video.style.filter).toBe("");
    ad = false;
    frames(1.2);
    expect(video.style.filter).toBe("blur(3.5vh)");
    expect(onOff).not.toHaveBeenCalled();
  });

  it("keeps filtering while the page draws no frames (a covered window, a hidden tab)", () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
    player = 41.5;
    start(platformWith(clock));
    for (let t = 0; t < 2; t += 0.25) {
      player += 0.25;
      vi.advanceTimersByTime(250);
    }
    expect(video.style.filter).toBe("blur(3.5vh)");
  });
});
