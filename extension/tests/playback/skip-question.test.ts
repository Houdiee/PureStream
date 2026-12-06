import { describe, expect, it } from "vitest";
import { jumpBack, joinJump, REACTION_S } from "../../src/playback/skip-question";

describe("a skip's stretch", () => {
  it("starts the viewer's reaction time before their first jump", () => {
    expect(joinJump(null, 302, 312)).toEqual({ start: 302 - REACTION_S, end: 312, jumped: 10 });
  });

  it("keeps that start when the next jump follows on", () => {
    const first = joinJump(null, 302, 312);
    expect(joinJump(first, 313, 323)).toEqual({ start: 302 - REACTION_S, end: 323, jumped: 20 });
  });

  it("never starts before the content does", () => {
    expect(joinJump(null, 0.3, 10.3)?.start).toBe(0);
  });

  it("starts afresh when the next jump doesn't follow on (played on past the window, or from elsewhere)", () => {
    const first = joinJump(null, 302, 312);
    expect(joinJump(first, 330, 340)).toEqual({ start: 330 - REACTION_S, end: 340, jumped: 10 });
  });

  it("takes the 5 s and 30 s edges as skips", () => {
    expect(joinJump(null, 300, 305)).not.toBeNull();
    expect(joinJump(null, 300, 330)).not.toBeNull();
  });

  it("isn't a skip when the jump is a nudge or skimming", () => {
    expect(joinJump(null, 300, 302)).toBeNull();
    expect(joinJump(null, 300, 360)).toBeNull();
  });
});

describe("a jump back while the question is up", () => {
  const skip = { start: 302 - REACTION_S, end: 312, jumped: 10 };

  it("changes nothing when it lands after it", () => {
    expect(jumpBack(skip, 315)).toBe(skip);
  });

  it("leaves a stretch that grows again with the jumps that follow on from where it landed", () => {
    const cut = jumpBack(skip, 307);
    expect(joinJump(cut, 308, 318)).toEqual({ start: 302 - REACTION_S, end: 318, jumped: 15 });
  });
});
