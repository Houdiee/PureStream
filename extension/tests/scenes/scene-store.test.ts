import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errAsync, okAsync } from "neverthrow";
import { createSceneStore } from "../../src/scenes/scene-store";
import type { PersonalReports } from "../../src/scenes/personal-reports";
import type { OwnReports, Range, Severity, ViewingContext } from "../../src/model";

const toBackground = vi.hoisted(() => vi.fn());
const savePersonalReports = vi.hoisted(() => vi.fn());
vi.mock("../../src/messaging", () => ({ toBackground }));
vi.mock("../../src/scenes/personal-reports", () => ({ savePersonalReports }));
vi.mock("../../src/error", () => ({ showError: vi.fn() }));

const context: ViewingContext = { platform: "netflix", kind: "show", title: "Show", season: 1, episode: 1 };
const r = (start: number, end: number, severity: Severity): Range => ({ start, end, severity });
const nothingPersonal: PersonalReports = { upvotes: [], downvotes: [], off: [], overrides: [], link: null };
const make = (community: Range[] = [], own: Partial<OwnReports> = {}, personal: Partial<PersonalReports> = {}) =>
  createSceneStore(context, community, { upvotes: [], downvotes: [], ...own }, { ...nothingPersonal, ...personal });
// What applies, as bare ranges in time order.
const applied = (scenes: ReturnType<typeof make>) =>
  scenes
    .segments()
    .map(({ start, end, severity }) => r(start, end, severity))
    .sort((a, b) => a.start - b.start || a.severity - b.severity);
// The first of a list the test knows isn't empty.
const firstOf = <T>(items: readonly T[]): T => {
  const [item] = items;
  if (item === undefined) throw new Error("empty");
  return item;
};
const lastSaved = () => toBackground.mock.lastCall?.[1].reports as OwnReports;

beforeEach(() => {
  toBackground.mockReset().mockReturnValue(okAsync(undefined));
  savePersonalReports.mockReset().mockReturnValue(okAsync(undefined));
});
afterEach(() => vi.useRealTimers());

describe("what applies", () => {
  it("applies community segments as they are", () => {
    expect(applied(make([r(100, 140, 2)]))).toEqual([r(100, 140, 2)]);
  });

  it("replaces a community segment with the viewer's own of the same severity", () => {
    expect(applied(make([r(100, 140, 2)], { upvotes: [r(105, 150, 2)] }))).toEqual([r(105, 150, 2)]);
  });

  it("keeps a community segment of another severity under the viewer's own", () => {
    expect(applied(make([r(100, 140, 2)], { upvotes: [r(100, 140, 3)] }))).toEqual([r(100, 140, 2), r(100, 140, 3)]);
  });

  it("hides a community segment the viewer downvoted", () => {
    expect(applied(make([r(100, 140, 2)], { downvotes: [r(100, 140, 2)] }))).toEqual([]);
  });

  it("hides the viewer's own shared report with a personal downvote, but not with a shared one", () => {
    expect(applied(make([], { upvotes: [r(100, 140, 2)] }, { downvotes: [r(100, 140, 2)] }))).toEqual([]);
    expect(applied(make([], { upvotes: [r(100, 140, 2)], downvotes: [r(100, 140, 2)] }))).toEqual([r(100, 140, 2)]);
  });

  it("doesn't apply a switched-off scene, but still lists it", () => {
    const scenes = make([r(100, 140, 2)], {}, { off: [r(100, 140, 2)] });
    expect(applied(scenes)).toEqual([]);
    expect(scenes.rows().map((s) => s.off)).toEqual(["switched"]);
  });

  it("cuts the viewer's own reports to the length the API keeps", () => {
    expect(applied(make([], { upvotes: [r(0, 900, 3)] }))).toEqual([r(0, 600, 3)]);
  });

  it("applies a severity override at the viewer's severity, under the same key", () => {
    const scenes = make([r(100, 140, 2)], {}, { overrides: [{ range: r(100, 140, 2), as: 3 }] });
    const segment = firstOf(scenes.segments());
    expect(segment).toMatchObject({ severity: 3, origin: "community" });
    scenes.downvote(r(500, 520, 1));
    expect(firstOf(scenes.segments()).key).toBe(segment.key);
  });
});

describe("scene rows", () => {
  const changeOf = (community: Range[], own: Range[], downvotes: Range[] = []) =>
    make(community, { upvotes: own, downvotes })
      .rows()
      .map((s) => [s.change, s.change === "fixed" ? s.original : null]);

  it("calls the viewer's own scene with nothing under it reported", () => {
    expect(changeOf([], [r(100, 140, 2)])).toEqual([["reported", null]]);
  });

  it("calls the same bounds within a second confirmed", () => {
    expect(changeOf([r(100, 140, 2)], [r(100.5, 140.5, 2)])).toEqual([["confirmed", null]]);
  });

  it("calls other timing a fix, and keeps what it corrected", () => {
    expect(changeOf([r(100, 140, 2)], [r(90, 150, 2)])).toEqual([["fixed", r(100, 140, 2)]]);
  });

  it("shows a fix at another severity as one row, the corrected scene hidden", () => {
    expect(changeOf([r(100, 140, 2)], [r(100, 140, 3)], [r(100, 140, 2)])).toEqual([["fixed", r(100, 140, 2)]]);
  });
});

describe("edits", () => {
  it('"Yes" makes the community segment the viewer\'s own, confirmed', async () => {
    const scenes = make([r(100, 140, 2)]);
    const segment = firstOf(scenes.segments());
    scenes.upvote(segment, { replaces: segment });
    expect(scenes.rows().map((s) => s.change)).toEqual(["confirmed"]);
    expect(await scenes.flush()).toBe(true);
    expect(lastSaved()).toEqual({ upvotes: [r(100, 140, 2)], downvotes: [] });
  });

  it("a fix at another severity downvotes the original; revert puts it back", async () => {
    const scenes = make([r(100, 140, 2)]);
    const segment = firstOf(scenes.segments());
    scenes.upvote(r(100, 140, 3), { replaces: segment });
    expect(applied(scenes)).toEqual([r(100, 140, 3)]);
    await scenes.flush();
    expect(lastSaved()).toEqual({ upvotes: [r(100, 140, 3)], downvotes: [r(100, 140, 2)] });

    scenes.revert(firstOf(scenes.rows()).key);
    expect(applied(scenes)).toEqual([r(100, 140, 2)]);
    await scenes.flush();
    expect(lastSaved()).toEqual({ upvotes: [], downvotes: [] });
  });

  it('"No" flags a scene; taking the flag back restores it', () => {
    const scenes = make([r(100, 140, 2)]);
    const segment = firstOf(scenes.segments());
    scenes.downvote(segment);
    expect(applied(scenes)).toEqual([]);
    expect(scenes.rows().map((s) => s.off)).toEqual(["flagged"]);
    scenes.setFiltered(segment.key, true);
    expect(applied(scenes)).toEqual([r(100, 140, 2)]);
  });

  it("taking back a flag that covered two scenes keeps the other one down", () => {
    const scenes = make([r(100, 130, 2), r(300, 330, 2)]);
    scenes.downvote(r(0, 400, 2));
    const first = firstOf(scenes.rows());
    scenes.setFiltered(first.key, true);
    expect(applied(scenes)).toEqual([r(100, 130, 2)]);
  });

  it("deletes the viewer's own scene, and Undo brings it back", () => {
    const scenes = make([], { upvotes: [r(100, 140, 2)] });
    const key = firstOf(scenes.rows()).key;
    scenes.remove(key);
    expect(scenes.rows()).toEqual([]);
    scenes.undoRemove(key);
    expect(applied(scenes)).toEqual([r(100, 140, 2)]);
  });

  it("making a shared report personal withdraws it for everyone and keeps it for the viewer", async () => {
    const scenes = make([], { upvotes: [r(100, 140, 2)] });
    scenes.makePersonal(firstOf(scenes.rows()).key);
    expect(scenes.rows().map((s) => s.origin)).toEqual(["personal"]);
    expect(savePersonalReports.mock.lastCall?.[1].upvotes).toEqual([r(100, 140, 2)]);
    await scenes.flush();
    expect(lastSaved()).toEqual({ upvotes: [], downvotes: [] });
  });

  it("switching a scene off is personal: saved in the browser, never sent", async () => {
    const scenes = make([r(100, 140, 2)]);
    scenes.setFiltered(firstOf(scenes.rows()).key, false);
    expect(savePersonalReports.mock.lastCall?.[1].off).toEqual([r(100, 140, 2)]);
    expect(await scenes.flush()).toBe(true);
    expect(toBackground).not.toHaveBeenCalled();
  });
});

describe("saving", () => {
  it("refuses a report past the API's limit, which a deletion still gets under", () => {
    const scenes = make([], { upvotes: Array.from({ length: 50 }, (_, i) => r(i * 60, i * 60 + 10, 1)) });
    expect(scenes.upvote(r(4000, 4010, 2))).toBe(false);
    expect(scenes.segments()).toHaveLength(50);
    // Changing one already there doesn't add one.
    expect(scenes.upvote(r(0, 20, 1), { replaces: { key: scenes.segments()[0]!.key } })).toBe(true);
  });

  it("saves shared changes once, 1 s after the last one", async () => {
    vi.useFakeTimers();
    const scenes = make([r(100, 140, 2), r(300, 320, 1)]);
    scenes.downvote(r(100, 140, 2));
    await vi.advanceTimersByTimeAsync(500);
    // A second change half a second later starts the wait again.
    scenes.downvote(r(300, 320, 1));
    await vi.advanceTimersByTimeAsync(999);
    expect(toBackground).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(toBackground).toHaveBeenCalledTimes(1);
    expect(toBackground.mock.lastCall?.[0]).toBe("PUT_REPORTS");
  });

  it("saves nothing once discarded (Delete my data), not even a change waiting to go", async () => {
    vi.useFakeTimers();
    const scenes = make([r(100, 140, 2), r(300, 320, 1)]);
    scenes.downvote(r(100, 140, 2));
    scenes.discard();
    expect(scenes.downvote(r(300, 320, 1))).toBe(false);
    expect(scenes.setFiltered(firstOf(scenes.rows()).key, false)).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await scenes.flush()).toBe(true);
    expect(toBackground).not.toHaveBeenCalled();
    expect(savePersonalReports).not.toHaveBeenCalled();
  });

  it("keeps a failed save pending, so the next flush sends it again", async () => {
    toBackground.mockReturnValueOnce(errAsync({ tag: "FetchError::Network", cause: "offline" }));
    const scenes = make([r(100, 140, 2)]);
    scenes.downvote(r(100, 140, 2));
    expect(await scenes.flush()).toBe(false);
    expect(await scenes.flush()).toBe(true);
    expect(toBackground).toHaveBeenCalledTimes(2);
    expect(lastSaved()).toEqual({ upvotes: [], downvotes: [r(100, 140, 2)] });
  });
});

describe("what a share link carries", () => {
  it("the scenes filtered for the viewer, at the severity they apply: none switched off or flagged", () => {
    const scenes = make(
      [r(10, 20, 3), r(30, 40, 2), r(50, 60, 1), r(70, 80, 3)],
      { upvotes: [r(100, 140, 2)], downvotes: [r(30, 40, 2)] },
      { upvotes: [r(200, 230, 1)], off: [r(50, 60, 1)], overrides: [{ range: r(70, 80, 3), as: 2 }] },
    );
    expect(scenes.shareable({ communityReportsEnabled: true })).toEqual([r(10, 20, 3), r(70, 80, 2), r(100, 140, 2), r(200, 230, 1)]);
  });

  it("only the viewer's own while Community reports is off, as they filter it", () => {
    const scenes = make([r(10, 20, 3)], { upvotes: [r(100, 140, 2)] });
    expect(scenes.shareable({ communityReportsEnabled: false })).toEqual([r(100, 140, 2)]);
  });
});

describe("adding a share link", () => {
  const before: Partial<PersonalReports> = { upvotes: [r(200, 230, 1)], off: [r(10, 20, 3)] };

  it("makes its scenes the Just me set in place of everyone's, saved at once, and leaves shared reports alone", () => {
    const scenes = make([r(10, 20, 3), r(600, 620, 2)], { upvotes: [r(100, 140, 2)] }, before);
    scenes.addLink([r(500, 530, 3)]);
    expect(applied(scenes)).toEqual([r(100, 140, 2), r(500, 530, 3)]);
    expect(scenes.rows().map((row) => row.origin)).toEqual(["shared", "personal"]);
    expect(scenes.linked()).toBe(true);
    expect(savePersonalReports).toHaveBeenLastCalledWith(context, {
      ...nothingPersonal,
      upvotes: [r(500, 530, 3)],
      link: { before: { upvotes: [r(200, 230, 1)], downvotes: [], off: [r(10, 20, 3)], overrides: [] } },
    });
    expect(toBackground).not.toHaveBeenCalled();
  });

  it("stays as it was added: a community scene reported since doesn't apply", () => {
    const scenes = make([r(600, 620, 2)], {}, { upvotes: [r(500, 530, 3)], link: { before: nothingPersonal } });
    expect(applied(scenes)).toEqual([r(500, 530, 3)]);
  });

  it("removed, puts back everyone's scenes and the viewer's own set, dropping changes made to the link's; Undo adds it again", () => {
    const scenes = make([r(10, 20, 3), r(600, 620, 2)], {}, before);
    scenes.addLink([r(500, 530, 3)]);
    scenes.upvote(r(700, 710, 1), { personal: true });
    const removed = scenes.removeLink();
    expect(applied(scenes)).toEqual([r(200, 230, 1), r(600, 620, 2)]);
    expect(scenes.linked()).toBe(false);
    scenes.restorePersonal(removed);
    expect(applied(scenes)).toEqual([r(500, 530, 3), r(700, 710, 1)]);
  });

  it("over another link, still puts back what the viewer had before the first", () => {
    const scenes = make([], {}, before);
    scenes.addLink([r(500, 530, 3)]);
    scenes.addLink([r(800, 820, 2)]);
    expect(applied(scenes)).toEqual([r(800, 820, 2)]);
    scenes.removeLink();
    expect(applied(scenes)).toEqual([r(200, 230, 1)]);
  });
});
