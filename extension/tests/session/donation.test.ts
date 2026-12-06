import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { stopDonationWatch, TITLES_PER_ASK, watchForDonation, WATCHED_MS } from "../../src/session/donation";
import type { ViewingContext } from "../../src/model";

const question = vi.hoisted(() => vi.fn(() => "the question"));
const anyOpen = vi.hoisted(() => vi.fn(() => false));
const close = vi.hoisted(() => vi.fn());
vi.mock("../../src/toast", () => ({ toast: { question, anyOpen, close } }));
vi.mock("../../src/ui/overlay/panels", () => ({ currentPanel: () => null }));

const episode = (n: number): ViewingContext => ({ platform: "netflix", kind: "show", title: "Show", season: 1, episode: n });
const video = (paused = false) => ({ paused }) as HTMLVideoElement;
const stored = () => fakeBrowser.storage.local.get("donation").then((o) => o.donation as { watched: number; owed: boolean } | undefined);

// Plays `ms` of a title, letting each check's storage read settle.
const play = async (ms: number) => {
  for (let t = 0; t < ms; t += 5000) await vi.advanceTimersByTimeAsync(5000);
};
const watch = async (n: number, ms = WATCHED_MS) => {
  watchForDonation(video(), episode(n));
  await play(ms);
  stopDonationWatch();
};

beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
  question.mockReset().mockReturnValue("the question");
  anyOpen.mockReset().mockReturnValue(false);
  close.mockReset();
});
afterEach(() => {
  stopDonationWatch();
  vi.useRealTimers();
});

describe("asking for donations", () => {
  it("counts a title once it has played five minutes, not before, and not while paused", async () => {
    watchForDonation(video(true), episode(1));
    await play(WATCHED_MS * 2);
    stopDonationWatch();
    await watch(1, WATCHED_MS - 5000);
    expect(await stored()).toBeUndefined();
    await watch(1);
    expect((await stored())?.watched).toBe(1);
  });

  it("doesn't count the same title twice in a row (a reload)", async () => {
    await watch(1);
    await watch(1);
    expect((await stored())?.watched).toBe(1);
  });

  it("asks on every 40th title, and only then", async () => {
    for (let n = 1; n < TITLES_PER_ASK; n++) await watch(n);
    expect(question).not.toHaveBeenCalled();
    await watch(TITLES_PER_ASK);
    expect(question).toHaveBeenCalledOnce();
    for (let n = TITLES_PER_ASK + 1; n < 2 * TITLES_PER_ASK; n++) await watch(n);
    expect(question).toHaveBeenCalledOnce();
    await watch(2 * TITLES_PER_ASK);
    expect(question).toHaveBeenCalledTimes(2);
  });

  it("closes its question on either answer, and Donate opens the donate page", async () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    for (let n = 1; n <= TITLES_PER_ASK; n++) await watch(n);
    const answers = (question.mock.lastCall as unknown as [string, { label: string; onClick: () => void }[]])[1];
    expect(answers.map((a) => a.label)).toEqual(["Not now", "Donate"]);
    for (const answer of answers) answer.onClick();
    expect(close.mock.calls).toEqual([["the question"], ["the question"]]);
    expect(open).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it("waits while another toast is up, then asks", async () => {
    for (let n = 1; n < TITLES_PER_ASK; n++) await watch(n);
    anyOpen.mockReturnValue(true);
    watchForDonation(video(), episode(TITLES_PER_ASK));
    await play(WATCHED_MS);
    expect(question).not.toHaveBeenCalled();
    expect((await stored())?.owed).toBe(true);
    anyOpen.mockReturnValue(false);
    await play(5000);
    expect(question).toHaveBeenCalledOnce();
    expect((await stored())?.owed).toBe(false);
  });
});
