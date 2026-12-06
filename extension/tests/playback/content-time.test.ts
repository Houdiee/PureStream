// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { err, ok } from "neverthrow";
import { createContentTime, type ContentTime } from "../../src/playback/content-time";
import { PlatformErr, type Ads, type ContentClock, type OnScreenClock, type Platform } from "../../src/platforms/platform";

const toast = vi.hoisted(() => ({ warn: vi.fn(() => "ad-toast"), close: vi.fn() }));
vi.mock("../../src/toast", () => ({ toast }));

// The player: its time, its stream's length, whether an ad shows, the ad time played so far
// (`adSoFar`), and whether its controls are up. Its clock shows the content's elapsed time (the
// player's less the ads), rounded down.
let player: number;
let stream: number;
let ad: boolean;
let adSoFar: number;
let controlsUp: boolean;
let stuck: number | null;
const video = Object.assign(new EventTarget(), { paused: false, seeking: false, playbackRate: 1 });
// A mock (it records its calls): the site's fake hover, which brings the controls up.
const forceHover = vi.fn((_video: unknown) => void (controlsUp = true));
const clock: OnScreenClock = {
  kind: "onScreen",
  counts: "up",
  rounds: "down",
  read: () => (controlsUp ? ok(stuck ?? Math.floor(player - adSoFar)) : err(PlatformErr.ClockNotFound())),
};
const detected = (contentClock: ContentClock): Ads => ({ kind: "detected", playing: () => ad, contentClock });
const platformWith = (ads: Ads, hover: (video: unknown) => void = forceHover) =>
  ({
    ads,
    timeline: { time: () => player, length: () => ok(stream), seek: vi.fn() },
    forceHover: hover,
  }) as unknown as Platform;
const onOff = vi.fn();
const onKnown = vi.fn();
const create = (platform: Platform) => createContentTime({ platform, video: video as unknown as HTMLVideoElement, onOff, onKnown });

// Plays on in frames of 16 ms; `duringAd` keeps the content still (an ad playing).
const play = (content: ContentTime, seconds: number, { duringAd = false } = {}) => {
  for (let t = 0; t < seconds; t += 0.016) {
    player += 0.016;
    if (duringAd) adSoFar += 0.016;
    vi.advanceTimersByTime(16);
    content.update();
  }
};
// A seek by anyone: the video fires `seeking` as it jumps, `seeked` once there.
const seekTo = (content: ContentTime, time: number) => {
  player = time;
  video.dispatchEvent(new Event("seeking"));
  video.dispatchEvent(new Event("seeked"));
  content.update();
};
const near = (actual: number | null, expected: number) => expect(actual).toBeCloseTo(expected, 1);

let content: ContentTime;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  vi.clearAllMocks();
  // A 2400 s episode with a 30 s ad before it, 10 s in.
  player = 40;
  stream = 2430;
  adSoFar = 30;
  ad = false;
  controlsUp = false;
  stuck = null;
  video.paused = false;
});
afterEach(() => {
  content?.stop();
  vi.useRealTimers();
});

describe("a site whose content clock isn't checked yet (none)", () => {
  it("takes the player's time, and turns filtering off at the first ad", () => {
    content = create(platformWith(detected({ kind: "none" })));
    expect(content.now()).toBe(40);
    ad = true;
    content.update();
    content.update();
    expect(onOff).toHaveBeenCalledTimes(1);
    expect(onOff).toHaveBeenCalledWith("ads", null);
  });
});

describe("a player whose time leaves ads out", () => {
  it("pauses through an ad, with a toast that closes when it ends", () => {
    content = create(platformWith(detected({ kind: "player" })));
    ad = true;
    content.update();
    expect(content.now()).toBeNull();
    expect(toast.warn).toHaveBeenCalledWith("Ad playing. Filtering is paused and picks up again once the ad ends", { duration: null });
    ad = false;
    content.update();
    expect(content.now()).toBe(40);
    expect(toast.close).toHaveBeenCalledWith("ad-toast");
    expect(onKnown).toHaveBeenCalled();
  });
});

describe("the on-screen clock", () => {
  it("knows nothing until it's read, bringing the controls up to read it", () => {
    content = create(platformWith(detected(clock)));
    content.update();
    expect(content.now()).toBeNull();
    expect(forceHover).toHaveBeenCalledWith(video);
    play(content, 1.1);
    near(content.now(), player - 30);
    expect(content.length()).toBeCloseTo(2400, 0);
    expect(onKnown).toHaveBeenCalled();
  });

  // `shows`: what the clock shows at a content time.
  it.each([
    ["elapsed, to the nearest second (Prime Video, live)", { counts: "up", rounds: "nearest" }, (t: number) => Math.round(t)],
    ["remaining, rounded down", { counts: "down", rounds: "down", contentLength: () => ok(2400) }, (t: number) => Math.floor(2400 - t)],
    [
      "remaining, to the nearest second",
      { counts: "down", rounds: "nearest", contentLength: () => ok(2400) },
      (t: number) => Math.round(2400 - t),
    ],
  ] as const)("reads a clock showing the time %s", (_name, format, shows) => {
    controlsUp = true;
    const other = { kind: "onScreen", ...format, read: () => ok(shows(player - adSoFar)) } as OnScreenClock;
    content = create(platformWith(detected(other)));
    play(content, 1.1);
    near(content.now(), player - 30);
  });

  it("needs no hover when the controls are already up", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    near(content.now(), player - 30);
    expect(forceHover).not.toHaveBeenCalled();
  });

  it("reads the clock again after a seek that isn't its own, once the video plays", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    controlsUp = false;
    // The site's keys or scrubber, while paused: nothing is read until it plays.
    video.paused = true;
    seekTo(content, 500);
    expect(content.now()).toBeNull();
    video.paused = false;
    play(content, 1.1);
    near(content.now(), player - 30);
    expect(forceHover).toHaveBeenCalledTimes(1);
  });

  it("gives the overlay the paused clock's second after a seek, while filtering waits for a tick", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    // The viewer scrubs while paused, the controls up, and the clock catches up a moment later.
    video.paused = true;
    stuck = 11;
    seekTo(content, 500.3);
    vi.advanceTimersByTime(250);
    // Still the time before the seek (live: Prime Video's, while it sought): not taken.
    expect(content.overlayNow()).toBeNull();
    stuck = null;
    vi.advanceTimersByTime(250);
    expect(content.now()).toBeNull();
    expect(Math.abs(content.overlayNow()! - 470.3)).toBeLessThanOrEqual(0.5);
    expect(content.seek(480)).toBe(true);
    video.paused = false;
    play(content, 1.1);
    near(content.now(), player - 30);
  });

  it("brings the controls up to glance at a clock paused from the start", () => {
    video.paused = true;
    content = create(platformWith(detected(clock)));
    expect(forceHover).toHaveBeenCalledWith(video);
    expect(content.overlayNow()).toBeNull();
    vi.advanceTimersByTime(250);
    expect(Math.abs(content.overlayNow()! - 10)).toBeLessThanOrEqual(0.5);
    expect(content.now()).toBeNull();
  });

  it("sees a seek in a frame before its event comes", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    player = 500;
    vi.advanceTimersByTime(16);
    content.update();
    expect(content.now()).toBeNull();
  });

  it("keeps the time across its own seeks, but not where the site sends one instead", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    controlsUp = false;
    expect(content.seek(20)).toBe(true);
    seekTo(content, 50);
    near(content.now(), 20);
    expect(forceHover).not.toHaveBeenCalled();
    // Prime Video sends a skip past a break back to the break.
    content.seek(1500);
    seekTo(content, 1300);
    expect(content.now()).toBeNull();
  });

  it("reads the clock after every ad, filtering nothing and keeping the toast until then", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    controlsUp = false;
    ad = true;
    play(content, 30, { duringAd: true });
    expect(content.now()).toBeNull();
    expect(toast.warn).toHaveBeenCalledTimes(1);
    ad = false;
    content.update();
    expect(content.now()).toBeNull();
    expect(toast.close).not.toHaveBeenCalled();
    expect(forceHover).toHaveBeenCalled();
    play(content, 1.1);
    near(content.now(), player - 60);
    expect(toast.close).toHaveBeenCalledWith("ad-toast");
  });

  it("keeps the time through a hidden tab's once-a-second ticks", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    controlsUp = false;
    for (let i = 0; i < 10; i++) {
      player += 1;
      vi.advanceTimersByTime(1000);
      content.update();
    }
    near(content.now(), player - 30);
  });

  it("reads the clock again when the video played on unwatched (a tab in the background)", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    controlsUp = false;
    // A 30 s ad came and went with no frames to see it.
    player += 60;
    adSoFar += 30;
    vi.advanceTimersByTime(60000);
    content.update();
    expect(content.now()).toBeNull();
    play(content, 1.1);
    near(content.now(), player - 60);
  });

  it("turns filtering off when the clock disagrees with no ad or seek seen (a broken ad selector)", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    controlsUp = false;
    play(content, 30, { duringAd: true });
    expect(onOff).not.toHaveBeenCalled();
    controlsUp = true;
    play(content, 1.1);
    expect(onOff).toHaveBeenCalledWith("adsMissed", null);
    expect(content.now()).toBeNull();
  });

  it("counts a tick on a frame where the player's time didn't move (a time that arrives every other frame)", () => {
    controlsUp = true;
    let arrived = player;
    const platform = {
      ...platformWith(detected(clock)),
      timeline: { time: () => arrived, length: () => ok(stream), seek: vi.fn() },
    } as unknown as Platform;
    content = create(platform);
    // The clock ticks over to 11 on frame 62, whose player time hasn't arrived yet.
    for (let frame = 0; frame < 70; frame++) {
      player += 0.016;
      if (frame % 2 === 1) arrived = player;
      vi.advanceTimersByTime(16);
      content.update();
    }
    near(content.now(), arrived - 30);
  });

  it("doesn't count a stall against a reading (buffering after a seek)", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    for (let i = 0; i < 120; i++) {
      vi.advanceTimersByTime(16);
      content.update();
    }
    expect(onOff).not.toHaveBeenCalled();
    play(content, 1.1);
    near(content.now(), player - 30);
  });

  it("isn't failed by an ad during a reading", () => {
    content = create(platformWith(detected(clock)));
    content.update();
    ad = true;
    play(content, 15, { duringAd: true });
    ad = false;
    play(content, 1.1);
    expect(onOff).not.toHaveBeenCalled();
    near(content.now(), player - 45);
  });

  it("turns filtering off when the clock can't be found, or doesn't move in a second of playing", () => {
    forceHover.mockImplementationOnce(() => {});
    content = create(platformWith(detected(clock)));
    play(content, 1.2);
    expect(onOff).toHaveBeenCalledWith("clock", null);

    onOff.mockClear();
    content.stop();
    controlsUp = true;
    stuck = 12;
    content = create(platformWith(detected(clock)));
    play(content, 1.6);
    expect(onOff).toHaveBeenCalledWith("clock", null);
  });

  it("gives a clock that changed just before the reading until its next change 1.32 s later (Prime Video at the start, live)", () => {
    controlsUp = true;
    const early: OnScreenClock = { ...clock, read: () => ok(player - 30 < 11.32 ? 11 : 12) };
    content = create(platformWith(detected(early)));
    play(content, 1.45);
    expect(onOff).not.toHaveBeenCalled();
    expect(content.now()).not.toBeNull();
  });

  it("doesn't judge a reading on time it didn't watch (the tab in the background, a pause)", () => {
    forceHover.mockImplementationOnce(() => {});
    content = create(platformWith(detected(clock)));
    content.update();
    // Frames stop for 12 s while the video plays on.
    player += 12;
    vi.advanceTimersByTime(12000);
    content.update();
    expect(onOff).not.toHaveBeenCalled();
    play(content, 1.5);
    expect(onOff).not.toHaveBeenCalled();
    near(content.now(), player - 30);
  });

  it("gives the clock a full second from when it shows, however late the controls come up", () => {
    let upAt = Infinity;
    const late: OnScreenClock = {
      ...clock,
      read: () => (performance.now() >= upAt ? ok(Math.floor(player - adSoFar)) : err(PlatformErr.ClockNotFound())),
    };
    player = 40.2;
    content = create(platformWith(detected(late), () => void (upAt = performance.now() + 900)));
    play(content, 2);
    expect(onOff).not.toHaveBeenCalled();
    near(content.now(), player - 30);
  });

  it("reads again, bringing the controls up, when they hide on their own before a tick", () => {
    controlsUp = true;
    player = 40.2;
    content = create(platformWith(detected(clock)));
    play(content, 0.5);
    controlsUp = false;
    play(content, 2);
    expect(onOff).not.toHaveBeenCalled();
    expect(forceHover).toHaveBeenCalled();
    near(content.now(), player - 30);
  });

  it("places a mark made while the clock is being read at the moment of the press", async () => {
    content = create(platformWith(detected(clock)));
    content.update();
    player = 40.1;
    const marked = content.mark();
    play(content, 1.1);
    expect(await marked).toBeCloseTo(10.1, 1);
  });

  it("loses a mark when a seek or an ad comes before the reading", async () => {
    content = create(platformWith(detected(clock)));
    content.update();
    const beforeSeek = content.mark();
    seekTo(content, 500);
    expect(await beforeSeek).toBeNull();
    const beforeAd = content.mark();
    ad = true;
    content.update();
    expect(await beforeAd).toBeNull();
  });

  it("marks at once once read, and never in an ad", async () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    expect(await content.mark()).toBeCloseTo(player - 30, 1);
    ad = true;
    content.update();
    expect(await content.mark()).toBeNull();
  });

  it("keeps the time for a seek back into what played since the reading, not before it", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 5);
    controlsUp = false;
    seekTo(content, 42);
    near(content.now(), 12);
    seekTo(content, 39);
    expect(content.now()).toBeNull();
  });

  it("joins what its own skip jumped over once playback goes on from the landing, not before", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    controlsUp = false;
    // A skip from 11 s to 20 s, then a rewind into the skipped scene.
    content.seek(20);
    seekTo(content, 50);
    play(content, 0.5);
    seekTo(content, 45);
    near(content.now(), 15);
    // The site sending a skip elsewhere at once lands where nothing has played.
    content.seek(1500);
    seekTo(content, 1300);
    expect(content.now()).toBeNull();
  });

  it("reads again, rather than turning off, when the clock disagrees just after our own seek (Prime Video, live)", () => {
    controlsUp = true;
    content = create(platformWith(detected(clock)));
    play(content, 1.1);
    content.seek(1500);
    player = 1530;
    // The site shows an unplayed break's position, where it's about to send the video.
    stuck = 771;
    vi.advanceTimersByTime(16);
    content.update();
    vi.advanceTimersByTime(16);
    content.update();
    expect(onOff).not.toHaveBeenCalled();
    expect(content.now()).toBeNull();
    stuck = null;
    play(content, 1.3);
    near(content.now(), player - 30);
  });

  it("hands the ad toast on when filtering turns off after an ad", () => {
    // A hover that brings nothing up: the clock can't be read after the ad.
    content = create(platformWith(detected(clock), () => {}));
    ad = true;
    content.update();
    ad = false;
    play(content, 1.3);
    expect(onOff).toHaveBeenCalledWith("clock", "ad-toast");
  });
});

describe("a site whose ads can't be seen", () => {
  it("filters nothing when the content's length isn't known: the video may have ads", () => {
    content = create(platformWith({ kind: "undetected" }));
    content.update();
    expect(onOff).toHaveBeenCalledWith("adsUnseen", null);
  });

  it("filters as usual when the stream is as long as the content, until it gets longer", () => {
    stream = 2400;
    content = create(platformWith({ kind: "undetected", contentLength: () => ok(2400) }));
    play(content, 1);
    expect(onOff).not.toHaveBeenCalled();
    expect(content.now()).toBe(player);
    stream = 2460;
    content.update();
    expect(onOff).toHaveBeenCalledWith("adsUnseen", null);
  });
});
