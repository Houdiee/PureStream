import type { FilterAction } from "../config";

// A share of the window height, since players fill the window (derived in docs/extension.md, _Filter_).
const BLUR_VH = 3.5;

// `verb` while it happens, `done` once it has ("Blurring" / "Blurred a … scene").
export const ACTIONS: Record<FilterAction, { verb: string; done: string; filter?: string; muteable?: boolean }> = {
  // Not filtered, but the sound can still be cut.
  Nothing: { verb: "Muting", done: "Muted", muteable: true },
  Skip: { verb: "Skipping", done: "Skipped" },
  Blur: { verb: "Blurring", done: "Blurred", filter: `blur(${BLUR_VH}vh)`, muteable: true },
  Blackout: { verb: "Blacking out", done: "Blacked out", filter: "brightness(0)", muteable: true },
};
