import { beforeEach, describe, expect, it, vi } from "vitest";
import { okAsync } from "neverthrow";

// The player's answer: its playhead and length (seconds), and whether an ad plays.
const toMainWorld = vi.hoisted(() => vi.fn());
vi.mock("../../src/messaging", () => ({ DISNEYPLUS_PLAYER: "DISNEYPLUS_PLAYER", toMainWorld }));

const answers = (position: number, length: number) => toMainWorld.mockReturnValue(okAsync({ position, length, ad: false }));
const episode = { currentSrc: "blob:episode", currentTime: 20, seeking: false, playbackRate: 1 } as HTMLVideoElement;
const trailer = { currentSrc: "blob:trailer", currentTime: 0, seeking: false, playbackRate: 1 } as HTMLVideoElement;

// The adapter keeps the player's last answer between reads, so each test starts from a fresh module.
const fresh = async () => {
  vi.resetModules();
  return (await import("../../src/platforms/disneyplus")).disneyplus.timeline;
};
// Lets the one request in flight answer.
const answered = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => toMainWorld.mockReset());

describe("Disney+'s player state", () => {
  it("belongs to the video it was read for: a new video's length is unknown until the player answers for it", async () => {
    answers(600, 3318);
    const timeline = await fresh();
    timeline.length(episode);
    await answered();
    expect(timeline.length(episode)._unsafeUnwrap()).toBe(3318);
    await answered();
    // A short video after the episode (a trailer) never gets the episode's length, which would pass for a title.
    answers(5, 90);
    expect(timeline.length(trailer).isErr()).toBe(true);
    await answered();
    expect(timeline.length(trailer)._unsafeUnwrap()).toBe(90);
  });
});

describe("Disney+'s content time", () => {
  it("never steps back during plain playback: a reading a moment behind is its own lag, one ahead corrects it", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const video = { currentSrc: "blob:episode", currentTime: 20, seeking: false, playbackRate: 1 } as HTMLVideoElement;
    answers(600, 3318);
    const timeline = await fresh();
    timeline.time(video);
    await answered();
    expect(timeline.time(video)).toBe(600);
    await answered();

    // A second on: the playhead was read a moment before the video's time was.
    now.mockReturnValue(2000);
    video.currentTime = 21;
    answers(600.9, 3318);
    timeline.time(video);
    await answered();
    expect(timeline.time(video)).toBe(601);
    await answered();

    answers(601.4, 3318);
    timeline.time(video);
    await answered();
    expect(timeline.time(video)).toBe(601.4);
    now.mockRestore();
  });
});
