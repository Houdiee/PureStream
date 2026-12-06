// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { okAsync } from "neverthrow";

// The player's answer: its stream and content time (ms), or null before it's ready.
const toMainWorld = vi.hoisted(() => vi.fn());
vi.mock("../../src/messaging", () => ({ HBOMAX_PLAYER: "HBOMAX_PLAYER", toMainWorld }));

const answers = (streamMs: number, contentMs: number) => toMainWorld.mockReturnValue(okAsync({ streamMs, contentMs }));
const video = { currentSrc: "blob:a", currentTime: 100 } as HTMLVideoElement;
const showAd = (shown: boolean) => {
  document.body.innerHTML = `<div data-testid="ad" style="visibility: ${shown ? "visible" : "hidden"}"></div>`;
};

// The player's offset is kept between reads, so each test starts from a fresh module.
const fresh = async () => {
  vi.resetModules();
  return (await import("../../src/platforms/hbomax")).hbomax.timeline.time;
};
// The time after a few reads a second apart, each giving the player time to answer (one request is in flight at a
// time, at most twice a second).
let clock = 0;
const settled = async (time: (video: HTMLVideoElement) => number) => {
  let read = time(video);
  for (let i = 0; i < 5 && Number.isNaN(read); i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    clock += 1000;
    read = time(video);
  }
  return read;
};

afterEach(() => vi.restoreAllMocks());

beforeEach(() => {
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  toMainWorld.mockReset();
  Object.assign(video, { currentSrc: "blob:a", currentTime: 100 });
  showAd(false);
});

describe("HBO Max's time", () => {
  it("is unknown until the player answers, then the video's less the ads before it", async () => {
    answers(130_000, 70_000);
    const time = await fresh();
    expect(time(video)).toBeNaN();
    expect(await settled(time)).toBeCloseTo(40, 3);
  });

  it("is unknown on another source until the player answers for it (live: a seek across a break swaps it)", async () => {
    answers(130_000, 70_000);
    const time = await fresh();
    await settled(time);
    Object.assign(video, { currentSrc: "blob:b" });
    toMainWorld.mockReturnValue(okAsync(null));
    expect(await settled(time)).toBeNaN();
    // Then the player answers for the new source.
    answers(130_000, 70_000);
    expect(await settled(time)).toBeCloseTo(40, 3);
  });

  it("is unknown from an ad until the player answers after it", async () => {
    answers(130_000, 70_000);
    const time = await fresh();
    await settled(time);
    showAd(true);
    expect(await settled(time)).toBeNaN();
    showAd(false);
    answers(160_000, 70_000);
    expect(await settled(time)).toBeCloseTo(10, 3);
  });
});
