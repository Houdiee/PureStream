// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ok, ResultAsync } from "neverthrow";
import { defaults, isTitleOnly, listingFromLine, oneAtATime, readListing } from "../../src/platforms/platform";
import { tagOf } from "./tag-of";

// A video with a source, at `top` in a 1024 × 768 window.
const videoAt = (top: number, paused: boolean) => {
  const video = document.createElement("video");
  Object.defineProperty(video, "currentSrc", { value: "blob:video" });
  Object.defineProperty(video, "paused", { value: paused });
  video.getBoundingClientRect = () => ({ top, left: 0, width: 1024, height: 538, bottom: top + 538, right: 1024 }) as DOMRect;
  document.body.append(video);
  return video;
};

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const element = (html: string) => {
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  return template.content.firstElementChild!;
};

describe("the default video", () => {
  it("is the one on screen, even paused, over one playing out of sight (Prime Video, live)", () => {
    videoAt(-629, false);
    const player = videoAt(0, true);
    expect(defaults.getVideoElement()._unsafeUnwrap()).toBe(player);
  });

  it("is none when no video is on screen", () => {
    videoAt(-629, false);
    expect(defaults.getVideoElement()._unsafeUnwrapErr().tag).toBe("PlatformError::VideoNotFound");
  });

  it("is none when the only one in the window is 0x0 (Prime Video's closed player keeps its video so, live)", () => {
    const closed = videoAt(0, false);
    closed.getBoundingClientRect = () => ({ top: 300, left: 500, width: 0, height: 0, bottom: 300, right: 500 }) as DOMRect;
    expect(defaults.getVideoElement()._unsafeUnwrapErr().tag).toBe("PlatformError::VideoNotFound");
  });

  it("is the playing one when both are on screen", () => {
    videoAt(0, true);
    const playing = videoAt(100, false);
    expect(defaults.getVideoElement()._unsafeUnwrap()).toBe(playing);
  });
});

describe("readListing: movie or show", () => {
  const show = { season: 1, episode: 2 };
  it.each([
    ["a show sign and a movie sign", { show, movie: true }, "PlatformError::KindConflict"],
    ["an episode line that parses", { show, movie: false }, "show"],
    ["episodic text that doesn't parse", { show: null, movie: true, episodeText: "Episode 3" }, "PlatformError::EpisodeUnreadable"],
    ["the site's movie sign", { show: null, movie: true }, "movie"],
    [
      "a title and no sign of either kind",
      { show: null, movie: false, episodeText: "The Christmas Special" },
      "PlatformError::KindUnknown",
    ],
  ])("%s", (_name, input, expected) => {
    expect(tagOf(readListing({ title: ok("Title"), ...input }))).toBe(expected);
  });
});

describe("listingFromLine and isTitleOnly", () => {
  const PRIME = /S(?<season>\d+)\s+E(?<episode>\d+)(?:\s+(?<episodeTitle>.+))?/;

  it("reads the season, episode and episode title from the line", () => {
    const result = listingFromLine(ok("Invincible"), element("<span>S4 E1 MAKING THE WORLD A BETTER PLACE</span>"), PRIME);
    expect(result._unsafeUnwrap()).toEqual({
      kind: "show",
      title: "Invincible",
      season: 4,
      episode: 1,
      episodeTitle: "MAKING THE WORLD A BETTER PLACE",
    });
  });

  it("treats a line with no episode title as a show without one", () => {
    expect(listingFromLine(ok("Show"), element("<span>S1 E2</span>"), PRIME)._unsafeUnwrap()).toEqual({
      kind: "show",
      title: "Show",
      season: 1,
      episode: 2,
    });
  });

  it("is a movie only when the block holds the title and nothing else", () => {
    const block = element("<div><div><span>Kung Fu Panda</span></div></div>");
    const title = block.querySelector("span");
    expect(isTitleOnly(title, block)).toBe(true);
    expect(isTitleOnly(title, element("<div><span>Kung Fu Panda</span><span>The Christmas Special</span></div>"))).toBe(false);
    expect(isTitleOnly(null, block)).toBe(false);
  });
});

describe("oneAtATime", () => {
  // A request answered when the test says so.
  const pending = () => {
    let answer!: (n: number) => void;
    return {
      request: () => ResultAsync.fromSafePromise(new Promise<number>((resolve) => (answer = resolve))),
      answer: (n: number) => answer(n),
    };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("asks again only once answered or after 5 s, and never uses an answer a newer request replaced", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const ask = oneAtATime({ info: vi.fn(), warn: vi.fn() }, "lookup");
    const used: number[] = [];
    const use = (n: number) => void used.push(n);
    const stalled = pending();
    ask(stalled.request, use);
    now = 4_999;
    const tooSoon = vi.fn(pending().request);
    ask(tooSoon, use);
    expect(tooSoon).not.toHaveBeenCalled();
    now = 5_000;
    const fresh = pending();
    ask(fresh.request, use);
    fresh.answer(2);
    await settle();
    // The stalled one lands last, and is ignored.
    stalled.answer(1);
    await settle();
    expect(used).toEqual([2]);
    // Answered, so the next goes out at once.
    const next = vi.fn(pending().request);
    ask(next, use);
    expect(next).toHaveBeenCalled();
  });
});

describe("oneAtATime, failing", () => {
  it("logs a failure once however often it repeats, and once more when it answers again", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const log = { info: vi.fn(), warn: vi.fn() };
    const ask = oneAtATime(log, "lookup", 100);
    const failing = () => ResultAsync.fromPromise(Promise.reject(new Error("gone")), (e) => e);
    for (let i = 0; i < 5; i++) {
      now += 100;
      ask(failing, () => {});
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    // And no faster than every 100 ms: this one is skipped.
    now += 50;
    const skipped = vi.fn(failing);
    ask(skipped, () => {});
    expect(skipped).not.toHaveBeenCalled();
    now += 50;
    ask(
      () => ResultAsync.fromSafePromise(Promise.resolve(1)),
      () => {},
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith("lookup answers again");
  });
});
