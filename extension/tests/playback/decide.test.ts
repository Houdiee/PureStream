import { describe, expect, it } from "vitest";
import {
  afterRewind,
  applicableOf,
  videoEffect,
  emptyTracking,
  endedScenes,
  letThrough,
  activeScenes,
  watched,
  type Pass,
} from "../../src/playback/decide";
import type { Config, SeveritySetting } from "../../src/config";
import type { Segment } from "../../src/scenes/segment";
import type { Severity } from "../../src/model";

const base: Config = {
  severities: { 1: { action: "Blur", mute: false }, 2: { action: "Blur", mute: false }, 3: { action: "Skip", mute: false } },
  enabled: true,
  promptsEnabled: true,
  skipPromptsEnabled: true,
  communityReportsEnabled: true,
};
const config = (changes: Partial<Config> = {}): Config => ({ ...base, ...changes });
const withSeverity = (severity: Severity, setting: Partial<SeveritySetting>): Config => ({
  ...base,
  severities: { ...base.severities, [severity]: { ...base.severities[severity], ...setting } },
});
const pass = (changes: Partial<Pass> = {}): Pass => ({
  now: 15,
  cause: "playback",
  applicable: [],
  tracking: emptyTracking(),
  config: config(),
  ...changes,
});
const scene = (key: string, start: number, end: number, severity: Severity, origin: Segment["origin"] = "community"): Segment => ({
  key,
  start,
  end,
  severity,
  origin,
});
const keys = (set: ReadonlySet<string>) => [...set].sort();

describe("which scenes can filter", () => {
  const segments = [scene("c0", 10, 20, 1), scene("s0", 30, 40, 2, "shared")];

  it("leaves community scenes out while Community reports is off, never the viewer's own", () => {
    expect(applicableOf(segments, config({ communityReportsEnabled: false }), null, null).map((s) => s.key)).toEqual(["s0"]);
  });

  it("swaps the scene open in the editor for its draft", () => {
    const draft = scene("draft", 12, 22, 1, "draft");
    expect(applicableOf(segments, config(), "c0", draft).map((s) => s.key)).toEqual(["s0", "draft"]);
  });
});

describe("activeScenes", () => {
  it("lets the highest severity win where scenes overlap, and remembers both were playing", () => {
    const result = activeScenes(pass({ applicable: [scene("c0", 10, 30, 1), scene("c1", 12, 20, 3)] }));
    expect(result.active?.key).toBe("c1");
    expect(keys(result.tracking.wasActive)).toEqual(["c0", "c1"]);
  });

  it("gives a blurred scene a toast, a skipped one none, and a let-through one its 'Showing' toast", () => {
    const applicable = [scene("c0", 10, 30, 1), scene("c1", 10, 30, 3), scene("c2", 10, 30, 2)];
    const result = activeScenes(pass({ applicable, tracking: letThrough(emptyTracking(), ["c2"]) }));
    expect(result.toasts.map((t) => [t.segment.key, t.as])).toEqual([
      ["c0", "filtered"],
      ["c2", "showing"],
    ]);
  });

  it("gives an unfiltered scene a toast only when it's muted", () => {
    const applicable = [scene("c0", 10, 30, 1)];
    expect(activeScenes(pass({ applicable, config: withSeverity(1, { action: "Nothing" }) })).toasts).toEqual([]);
    expect(activeScenes(pass({ applicable, config: withSeverity(1, { action: "Nothing", mute: true }) })).toasts).toHaveLength(1);
  });
});

describe("endedScenes", () => {
  const blurred = scene("c0", 10, 20, 1);
  const seen = (tracking = emptyTracking()) => ({ ...tracking, wasActive: new Set(["c0"]) });
  const at20 = (changes: Partial<Pass> = {}) => pass({ now: 20, applicable: [blurred], tracking: seen(), ...changes });

  it("turns a blurred scene's toast into the question once it was watched to its end", () => {
    const result = endedScenes(at20(), [blurred]);
    expect(result.toasts).toEqual([{ segment: blurred, then: "ask" }]);
    expect(result.tracking.asked.has("c0")).toBe(true);
  });

  it("never asks about the viewer's own scene, and notes it instead", () => {
    const own = scene("s0", 10, 20, 1, "shared");
    expect(endedScenes(at20({ applicable: [own] }), [own]).toasts).toEqual([{ segment: own, then: "note", done: "Blurred" }]);
  });

  it("never asks about a scene the viewer re-rated just for themselves, so their taste isn't shared", () => {
    const rerated = { ...scene("c0", 10, 20, 1), overriddenFrom: 3 as const };
    expect(endedScenes(at20({ applicable: [rerated] }), [rerated]).toasts).toEqual([{ segment: rerated, then: "note", done: "Blurred" }]);
    expect(endedScenes(at20({ applicable: [rerated] }), []).askNew).toBeUndefined();
  });

  it("closes the toast, with no question, after a seek past the scene", () => {
    const result = endedScenes(at20({ now: 25, cause: "seek" }), [blurred]);
    expect(result.toasts).toEqual([{ segment: blurred, then: "close" }]);
    expect(result.tracking.asked.has("c0")).toBe(true);
  });

  it("doesn't ask about a skipped scene unless the viewer chose to watch it", () => {
    const skipped = scene("c0", 10, 20, 3);
    expect(endedScenes(at20({ applicable: [skipped] }), []).askNew).toBeUndefined();
    expect(endedScenes(at20({ applicable: [skipped], tracking: seen(letThrough(emptyTracking(), ["c0"])) }), []).askNew).toBe(skipped);
  });

  it("asks about a scene only once", () => {
    const unfiltered = withSeverity(1, { action: "Nothing" });
    const first = endedScenes(at20({ config: unfiltered }), []);
    expect(first.askNew).toBe(blurred);
    expect(endedScenes(at20({ now: 21, config: unfiltered, tracking: first.tracking }), []).askNew).toBeUndefined();
  });

  it("asks nothing with prompts off", () => {
    expect(endedScenes(at20({ config: config({ promptsEnabled: false }) }), [blurred]).toasts[0]?.then).toBe("note");
  });
});

describe("a rewind", () => {
  it("filters again what was let through, and can ask again about scenes ahead, unless answered", () => {
    const tracking = {
      letThrough: new Set(["c0"]),
      asked: new Set(["c0", "c1"]),
      wasActive: new Set(["c0", "c1"]),
      answered: new Set(["c1"]),
    };
    const result = afterRewind(tracking, 5, [scene("c0", 10, 20, 1), scene("c1", 30, 40, 1)]);
    expect(keys(result.letThrough)).toEqual([]);
    expect(keys(result.asked)).toEqual(["c1"]);
    expect(keys(result.wasActive)).toEqual(["c1"]);
  });
});

describe("videoEffect", () => {
  const skip = scene("c0", 10, 20, 3);
  const forward = { direction: "forward" as const, failedSeek: null };

  it("clears the video with nothing active, and blurs a blurred scene", () => {
    expect(videoEffect(pass(), { ...forward, active: undefined }).effect).toEqual({ kind: "clear" });
    expect(videoEffect(pass(), { ...forward, active: scene("c0", 10, 20, 1) }).effect).toMatchObject({ kind: "filter" });
  });

  it("skips the whole chain of overlapping skip scenes, just past its end", () => {
    const applicable = [skip, scene("c1", 18, 30, 3), scene("c2", 29, 35, 3)];
    expect(videoEffect(pass({ applicable }), { ...forward, active: skip }).effect).toMatchObject({
      kind: "skip",
      target: 35.05,
      chainStart: 10,
      announce: true,
    });
  });

  it("rewinding into a skip scene goes to 5 s before it", () => {
    expect(videoEffect(pass({ applicable: [skip] }), { active: skip, direction: "backward", failedSeek: null }).effect).toMatchObject({
      target: 5,
    });
  });

  it("announces a chain once, and never for a change", () => {
    const once = videoEffect(pass({ applicable: [skip] }), { ...forward, active: skip });
    expect(videoEffect(pass({ applicable: [skip], tracking: once.tracking }), { ...forward, active: skip }).effect).toMatchObject({
      announce: false,
    });
    expect(videoEffect(pass({ applicable: [skip], cause: "change" }), { ...forward, active: skip }).effect).toMatchObject({
      announce: false,
    });
  });

  it("doesn't retry a timed-out seek from the same position", () => {
    const failedSeek = { target: 20.05, atPosition: 15 };
    expect(videoEffect(pass({ applicable: [skip] }), { active: skip, direction: "forward", failedSeek }).effect).toEqual({ kind: "none" });
  });

  it("mutes only an action that can be muted, with its mute on", () => {
    expect(videoEffect(pass({ config: withSeverity(1, { mute: true }) }), { ...forward, active: scene("c0", 10, 20, 1) }).mute).toBe(true);
    expect(videoEffect(pass({ config: withSeverity(3, { mute: true }) }), { ...forward, active: skip }).mute).toBe(false);
  });
});

describe("'Watch it'", () => {
  it("lets the chain through and makes it askable again", () => {
    const tracking = watched({ ...emptyTracking(), asked: new Set(["c0", "c1"]) }, ["c0", "c1"]);
    expect(keys(tracking.asked)).toEqual([]);
    expect(keys(tracking.letThrough)).toEqual(["c0", "c1"]);
  });
});
