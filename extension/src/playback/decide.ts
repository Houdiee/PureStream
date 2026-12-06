import type { Config } from "../config";
import { ACTIONS } from "./actions";
import { countsFor, type Segment } from "../scenes/segment";

// The pure decisions of a filtering pass: from the time, the scenes, what's known about them and the
// settings, what to filter and what to say. filtering.ts applies them to the video and the toasts.

// Why a pass runs. Toasts and questions only follow playback; a seek (the viewer's or a skip) or a
// change to the scenes or settings applies the filter quietly.
export type Cause = "playback" | "seek" | "change";

// What playback knows about each scene, by key, so a recompute never resets it. Replaced, never
// changed in place.
type Tracking = {
  // Let through by the viewer ("Stop", "Watch it").
  letThrough: ReadonlySet<string>;
  answered: ReadonlySet<string>;
  // Asked about, or skipped (a skip is asked about only after "Watch it").
  asked: ReadonlySet<string>;
  // Was playing. Only these are asked about, never a scene already past at the start or scrubbed past.
  wasActive: ReadonlySet<string>;
};

export const emptyTracking = (): Tracking => ({ letThrough: new Set(), answered: new Set(), asked: new Set(), wasActive: new Set() });

const withKeys = (set: ReadonlySet<string>, keys: string[]): ReadonlySet<string> => (keys.length ? new Set([...set, ...keys]) : set);
const withoutKeys = (set: ReadonlySet<string>, keys: string[]): ReadonlySet<string> =>
  keys.length ? new Set([...set].filter((key) => !keys.includes(key))) : set;

// "Stop" (or "Watch it"): the scenes play.
export const letThrough = (tracking: Tracking, keys: string[]): Tracking => ({
  ...tracking,
  letThrough: withKeys(tracking.letThrough, keys),
});
// "Watch it": the skipped chain plays from its start, and then it's been seen, so it can be asked about.
export const watched = (tracking: Tracking, keys: string[]): Tracking =>
  letThrough({ ...tracking, asked: withoutKeys(tracking.asked, keys) }, keys);
export const answered = (tracking: Tracking, key: string): Tracking => ({ ...tracking, answered: withKeys(tracking.answered, [key]) });

// Going back filters again whatever the viewer let through ("Stop", "Watch it"); only a downvote keeps
// a scene unfiltered. A scene rewound before its start can be asked about again, unless its question
// was answered (closing it with × or letting it expire isn't an answer).
export const afterRewind = (tracking: Tracking, now: number, known: Segment[]): Tracking => {
  const reset = known.filter((s) => !tracking.answered.has(s.key) && now < s.start).map((s) => s.key);
  return {
    ...tracking,
    letThrough: new Set(),
    asked: withoutKeys(tracking.asked, reset),
    wasActive: withoutKeys(tracking.wasActive, reset),
  };
};

// What can filter now: the scene store's segments (community ones only while Community reports is on),
// minus the scene open in the editor, plus the editor's draft.
export const applicableOf = (segments: Segment[], config: Config, exemptKey: string | null, draft: Segment | null): Segment[] => {
  const counts = countsFor(config);
  const applicable = segments.filter((s) => counts(s) && s.key !== exemptKey);
  return draft ? [...applicable, draft] : applicable;
};

// One pass's inputs. Each decision returns the next `tracking`, which the next decision takes.
export type Pass = { now: number; cause: Cause; applicable: Segment[]; tracking: Tracking; config: Config };

const settingOf = (s: Segment, config: Config) => config.severities[s.severity];

// A scene's toast while it plays: being filtered ("Blurring …" [Stop]) or let through ("Showing …").
type PlayingToast = { segment: Segment; as: "filtered" | "showing" };

// The scenes playing now, the one that applies (the highest severity wins) and their toasts.
export const activeScenes = ({ now, applicable, tracking, config }: Pass) => {
  const at = (s: Segment) => now >= s.start && now < s.end;
  const activeSegments = applicable.filter((s) => at(s) && !tracking.letThrough.has(s.key));
  const active = activeSegments.reduce<Segment | undefined>(
    (highest, s) => (!highest || s.severity > highest.severity ? s : highest),
    undefined,
  );
  // A blur, a blackout or a mute has a toast while it lasts; a skip and an unmuted "Nothing" don't.
  const filteredWithToast = activeSegments.filter((s) => {
    const { action, mute } = settingOf(s, config);
    return action === "Blur" || action === "Blackout" || (action === "Nothing" && mute);
  });
  const toasts: PlayingToast[] = [
    ...filteredWithToast.map((segment) => ({ segment, as: "filtered" as const })),
    // A scene that was let through keeps its toast ("Showing …") until it ends.
    ...applicable.filter((s) => tracking.letThrough.has(s.key) && at(s)).map((segment) => ({ segment, as: "showing" as const })),
  ];
  return {
    active,
    toasts,
    tracking: {
      ...tracking,
      wasActive: withKeys(
        tracking.wasActive,
        activeSegments.map((s) => s.key),
      ),
    },
  };
};

// What becomes of an ended scene's toast: closed, turned into the question, or a short note.
type EndedToast =
  { segment: Segment; then: "close" } | { segment: Segment; then: "ask" } | { segment: Segment; then: "note"; done: string };

// Scenes that ended: `endedToasts` (scenes whose toast is still open) hand their toast on; a scene
// seen without a toast (left unfiltered and unmuted, or watched after a skip) is asked about in a new one.
export const endedScenes = ({ now, cause, applicable, tracking, config }: Pass, endedToasts: Segment[]) => {
  let asked = tracking.asked;
  // A scene the viewer saw or heard: let through, or blurred, blacked out (sound and subtitles still
  // play) or left in view. Not a skip, unless they chose to watch it.
  const askable = (s: Segment) => tracking.letThrough.has(s.key) || settingOf(s, config).action !== "Skip";
  // Not a scene the viewer re-rated just for themselves: they've said how it applies to them, as with their own.
  const ask = (s: Segment) => config.promptsEnabled && s.origin === "community" && !s.overriddenFrom && !asked.has(s.key) && askable(s);
  // Jumped past or changed, not watched to its end: no question.
  if (cause !== "playback") {
    asked = withKeys(
      asked,
      applicable.filter((s) => now >= s.end && tracking.wasActive.has(s.key)).map((s) => s.key),
    );
  }
  const toasts = endedToasts.map((segment): EndedToast => {
    // The draft's toast just closes: the viewer is in the editor already.
    if (segment.origin === "draft" || cause !== "playback") return { segment, then: "close" };
    if (ask(segment)) {
      asked = withKeys(asked, [segment.key]);
      return { segment, then: "ask" };
    }
    return {
      segment,
      then: "note",
      done: tracking.letThrough.has(segment.key) ? "Showed" : ACTIONS[settingOf(segment, config).action].done,
    };
  });
  const askNew = applicable.find((s) => now >= s.end && tracking.wasActive.has(s.key) && ask(s));
  if (askNew) asked = withKeys(asked, [askNew.key]);
  return { toasts, askNew, tracking: { ...tracking, asked } };
};

// Skipping past one segment can land inside an overlapping one (a severity 3 spike inside a severity 1
// scene) and re-trigger, bouncing playback. So a skip clears the whole chain of transitively
// overlapping Skip segments.
const skipChainBounds = (segment: Segment, skipSegments: Segment[]): { start: number; end: number } => {
  let start = segment.start;
  let end = segment.end;
  let changed = true;
  while (changed) {
    changed = false;
    for (const s of skipSegments) {
      const touches = s.start <= end && s.end >= start;
      if (touches && (s.start < start || s.end > end)) {
        start = Math.min(start, s.start);
        end = Math.max(end, s.end);
        changed = true;
      }
    }
  }
  return { start, end };
};

// A forward skip lands just past the end; rewinding into a segment jumps to 5 s before it.
const SKIP_FORWARD_MARGIN = 0.05;
const SKIP_BACKWARD_MARGIN = 5;

// What to do to the video: clear it, filter it, skip, or leave it as it is.
export type Effect =
  | { kind: "clear" }
  | { kind: "filter"; filter: string }
  | { kind: "skip"; target: number; chainStart: number; chain: Segment[]; announce: boolean }
  | { kind: "none" };

export const videoEffect = (
  { now, cause, applicable, tracking, config }: Pass,
  {
    active,
    direction,
    failedSeek,
  }: { active: Segment | undefined; direction: "forward" | "backward"; failedSeek: { target: number; atPosition: number } | null },
) => {
  const mute = !!active && !!ACTIONS[settingOf(active, config).action].muteable && settingOf(active, config).mute;
  const result = (effect: Effect, next = tracking) => ({ mute, effect, tracking: next });
  if (!active) return result({ kind: "clear" });
  const { action } = settingOf(active, config);
  if (action !== "Skip") return result({ kind: "filter", filter: ACTIONS[action].filter ?? "" });

  const skipSegments = applicable.filter((s) => settingOf(s, config).action === "Skip");
  const { start: chainStart, end: chainEnd } = skipChainBounds(active, skipSegments);
  const target = direction === "backward" ? Math.max(0, chainStart - SKIP_BACKWARD_MARGIN) : chainEnd + SKIP_FORWARD_MARGIN;
  // Retrying a timed-out seek from the same position would just time out again.
  if (failedSeek && failedSeek.target === target && now === failedSeek.atPosition) return result({ kind: "none" });
  const chain = skipSegments.filter((s) => s.start <= chainEnd && s.end >= chainStart);
  // The "Skipped" toast is the only one: its "Adjust" replaces the after-scene question. Announced
  // once per chain (a seek that lands short skips again), and never for a change.
  const announce = cause !== "change" && !tracking.asked.has(active.key);
  return result(
    { kind: "skip", target, chainStart, chain, announce },
    {
      ...tracking,
      asked: withKeys(
        tracking.asked,
        chain.map((s) => s.key),
      ),
    },
  );
};
