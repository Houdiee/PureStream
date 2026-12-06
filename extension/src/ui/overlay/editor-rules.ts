import { sameRange, type Range, type Severity } from "../../model";
import type { SceneRow } from "../../scenes/scene-rules";

// The pure rules of the scene editor's Save; SceneEditor.tsx acts on them.

// What everyone else has: someone else's scene as reported, or the scene a fix of the viewer's corrected.
export const reportedOf = (scene: SceneRow): Range | null => {
  if (scene.change === "fixed") return scene.original;
  return scene.origin === "community" ? { start: scene.start, end: scene.end, severity: scene.overriddenFrom ?? scene.severity } : null;
};

// "For" starts on "Everyone", except for a scene that's already just the viewer's.
export const sharedAtOpenOf = (scene?: SceneRow) => !scene || (scene.origin !== "personal" && !scene.overriddenFrom);

// Something to save: a new scene, an edit, sharing what was only the viewer's, or keeping one of
// their shared reports just for themselves.
export const isDirty = (scene: SceneRow | undefined, draft: Range | null, share: boolean) =>
  !!draft && (!scene || !sameRange(draft, scene) || (share && !sharedAtOpenOf(scene)) || (!share && scene.origin === "shared"));

type SaveAction =
  | { kind: "close" }
  // The viewer's shared report, now just for them: withdrawn for everyone, kept (and edited) for them.
  | { kind: "makePersonal"; key: string; edit: Range | null }
  // Just for the viewer, only the severity: a severity override, not a report.
  | { kind: "override"; key: string; severity: Severity }
  // Back to exactly what was reported: the fix is withdrawn rather than saved as a confirmation.
  | { kind: "revert"; key: string }
  | { kind: "upvote"; range: Range; personal: boolean; replaces: { key: string } | undefined };

// What Save does with `toSave`. `unchanged`: it's the form's draft and nothing in it changed.
export const saveAction = (scene: SceneRow | undefined, toSave: Range | null, share: boolean, unchanged: boolean): SaveAction => {
  if (!toSave || unchanged) return { kind: "close" };
  if (scene) {
    if (!share && scene.origin === "shared")
      return { kind: "makePersonal", key: scene.key, edit: sameRange(toSave, scene) ? null : toSave };
    if (!share && scene.origin === "community" && toSave.start === scene.start && toSave.end === scene.end) {
      return { kind: "override", key: scene.key, severity: toSave.severity };
    }
    if (scene.change === "fixed" && sameRange(toSave, scene.original)) return { kind: "revert", key: scene.key };
  }
  return { kind: "upvote", range: toSave, personal: !share, replaces: scene && { key: scene.key } };
};
