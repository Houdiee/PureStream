import type { Range, Severity } from "../model";

// A time range to apply during playback, and where it comes from: the community (the API), the
// viewer's shared or personal reports, or the editor's draft. Playback tracks scenes by `key`. `overriddenFrom`: the
// severity it was reported at, when the viewer changed it just for themselves.
export type Origin = "community" | "shared" | "personal" | "draft";
export type Segment = Range & { key: string; origin: Origin; overriddenFrom?: Severity };

export const isOwn = (s: Segment) => s.origin !== "community";
// Whether a scene counts for the viewer: their own always, the community's only while Community reports is on.
export const countsFor =
  ({ communityReportsEnabled }: { communityReportsEnabled: boolean }) =>
  (s: { origin: Origin }) =>
    s.origin !== "community" || communityReportsEnabled;
export const isPersonal = (s: Segment) => s.origin === "personal";
