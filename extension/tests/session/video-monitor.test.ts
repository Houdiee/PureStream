import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { err, ok } from "neverthrow";
import { monitorVideo } from "../../src/session/video-monitor";
import { PlatformErr, type Platform } from "../../src/platforms/platform";
import type { Listing } from "../../src/model";

const episode = (n: number): Listing => ({ kind: "show", title: "The Sopranos", season: 1, episode: n });
// One <video> element whose source the player swaps, and what the page shows.
const video = { currentSrc: "blob:a", duration: 3251.7395, isConnected: true } as HTMLVideoElement;
let shown = episode(2);
const platform = {
  // As the real one: a video without a source isn't one.
  getVideoElement: () => (video.currentSrc ? ok(video) : err(PlatformErr.VideoNotFound())),
  getListing: () => ok(shown),
  timeline: { length: () => ok(2981.74) },
} as unknown as Platform;
const ticks: boolean[] = [];
const onLost = vi.fn();

let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  ticks.length = 0;
  onLost.mockClear();
  shown = episode(2);
  Object.assign(video, { currentSrc: "blob:a", duration: 3251.7395 });
  stop = monitorVideo({
    platform,
    onVideo: ({ isNewVideo }) => void ticks.push(isNewVideo),
    onLost,
    settled: () => true,
    enabled: () => true,
  }).stop;
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

const check = () => vi.advanceTimersByTimeAsync(1000);

describe("a new source in the same element", () => {
  it("is the same video when it's exactly as long and shows the same listing (HBO Max, a seek across a break)", async () => {
    await check();
    // A moment with no source at all, then the new one.
    Object.assign(video, { currentSrc: "", duration: Number.NaN });
    await check();
    Object.assign(video, { currentSrc: "blob:b", duration: 3251.7395 });
    await check();
    expect(ticks).toEqual([true, false, false]);
    expect(onLost).not.toHaveBeenCalled();
  });

  it("is a new video when its length differs (the next episode)", async () => {
    await check();
    Object.assign(video, { currentSrc: "blob:b", duration: 2900.12 });
    await check();
    expect(ticks).toEqual([true, false, true]);
  });

  it("is a new video when it's as long but shows another listing (live: two Netflix episodes started at one length)", async () => {
    await check();
    shown = episode(3);
    Object.assign(video, { currentSrc: "blob:b" });
    await check();
    expect(ticks).toEqual([true, false, true]);
  });
});
