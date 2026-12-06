import { describe, expect, it } from "vitest";
import { reportedOf, saveAction } from "../../../src/ui/overlay/editor-rules";
import type { SceneRow } from "../../../src/scenes/scene-rules";
import type { Range, Severity } from "../../../src/model";

const r = (start: number, end: number, severity: Severity): Range => ({ start, end, severity });
const base = (range: Range) => ({ ...range, key: "k", overriddenFrom: null, off: null });
const community: SceneRow = { ...base(r(10, 20, 2)), origin: "community", change: null };
const overridden: SceneRow = { ...community, severity: 1, overriddenFrom: 2 };
const ownReport: SceneRow = { ...base(r(10, 20, 2)), origin: "shared", change: "reported" };
const ownFix: SceneRow = { ...base(r(10, 25, 3)), origin: "shared", change: "fixed", original: r(10, 20, 2) };
const personal: SceneRow = { ...base(r(10, 20, 2)), origin: "personal", change: "reported" };

describe("reportedOf", () => {
  it("is the scene as everyone else has it", () => {
    expect(reportedOf(community)).toEqual(r(10, 20, 2));
    expect(reportedOf(overridden)).toEqual(r(10, 20, 2));
    expect(reportedOf(ownFix)).toEqual(r(10, 20, 2));
  });

  it("is nothing for a scene only the viewer reported", () => {
    expect(reportedOf(ownReport)).toBeNull();
  });
});

describe("saveAction", () => {
  it("closes when there's nothing to save", () => {
    expect(saveAction(community, null, true, false)).toEqual({ kind: "close" });
    expect(saveAction(community, r(10, 20, 2), true, true)).toEqual({ kind: "close" });
  });

  it("files a new scene for everyone or just the viewer", () => {
    expect(saveAction(undefined, r(10, 20, 2), true, false)).toEqual({
      kind: "upvote",
      range: r(10, 20, 2),
      personal: false,
      replaces: undefined,
    });
    expect(saveAction(undefined, r(10, 20, 2), false, false)).toEqual({
      kind: "upvote",
      range: r(10, 20, 2),
      personal: true,
      replaces: undefined,
    });
  });

  it("makes the viewer's shared report personal, with the edit if there is one", () => {
    expect(saveAction(ownReport, r(10, 20, 2), false, false)).toEqual({ kind: "makePersonal", key: "k", edit: null });
    expect(saveAction(ownReport, r(10, 22, 2), false, false)).toEqual({ kind: "makePersonal", key: "k", edit: r(10, 22, 2) });
    // Before a revert: the shared fix is kept, just for the viewer.
    expect(saveAction(ownFix, r(10, 20, 2), false, false)).toEqual({ kind: "makePersonal", key: "k", edit: r(10, 20, 2) });
  });

  it("overrides the severity when only that changes, just for the viewer", () => {
    expect(saveAction(community, r(10, 20, 3), false, false)).toEqual({ kind: "override", key: "k", severity: 3 });
  });

  it("files a personal scene for a timing change just for the viewer", () => {
    expect(saveAction(community, r(10, 22, 2), false, false)).toEqual({
      kind: "upvote",
      range: r(10, 22, 2),
      personal: true,
      replaces: { key: "k" },
    });
    expect(saveAction(personal, r(10, 20, 3), false, false)).toEqual({
      kind: "upvote",
      range: r(10, 20, 3),
      personal: true,
      replaces: { key: "k" },
    });
  });

  it("reverts a fix saved back to exactly what was reported", () => {
    expect(saveAction(ownFix, r(10, 20, 2), true, false)).toEqual({ kind: "revert", key: "k" });
  });

  it("shares a correction of someone else's scene", () => {
    expect(saveAction(community, r(10, 20, 3), true, false)).toEqual({
      kind: "upvote",
      range: r(10, 20, 3),
      personal: false,
      replaces: { key: "k" },
    });
    expect(saveAction(ownFix, r(10, 24, 3), true, false)).toEqual({
      kind: "upvote",
      range: r(10, 24, 3),
      personal: false,
      replaces: { key: "k" },
    });
  });
});
