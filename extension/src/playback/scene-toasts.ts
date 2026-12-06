import type { Segment } from "../scenes/segment";
import { currentConfig } from "../config";
import { type Severity, SEVERITY_LABELS } from "../model";
import { LAST_CHANCE_MS, STANDARD_MS, toast, type ToastAction, type ToastBar } from "../toast";
import { ACTIONS } from "./actions";
import type { Platform } from "../platforms/platform";
import { openSceneManager } from "../ui/overlay/panels";
import type { SceneStore } from "../scenes/scene-store";
import type { Skip, SkipAsk } from "./skip-question";

// "a suggestive scene", "an explicit scene": scenes are named by their label, lower case in a sentence.
const aScene = (severity: Severity) => {
  const label = SEVERITY_LABELS[severity].label.toLowerCase();
  return `${/^[aeiou]/.test(label) ? "an" : "a"} ${label} scene`;
};

// How much of the scene is still to come: its toast's bar.
const remaining = (segment: Segment, now: number) => Math.max(0, Math.min(1, (segment.end - now) / (segment.end - segment.start)));

// Whether the video plays, and how fast: a scene's bar drains with it.
export type Playback = { playing: () => boolean; rate: () => number };
type Bar = NonNullable<ToastBar>;

// A scene's bar is corrected only when it's off by more than this, so it drains smoothly between: set
// afresh every pass, it moved in steps with a player's time (live: Netflix's, every 0.25 s).
const BAR_TOLERANCE_S = 0.3;

// The scene still to come at `now`, draining at playback speed while the video plays.
const barOf = (segment: Segment, now: number, playback: Playback): Bar => ({
  from: remaining(segment, now),
  at: performance.now(),
  ms: playback.playing() ? ((segment.end - now) * 1000) / playback.rate() : null,
});

// Whether `bar` still shows where the scene is: the same playing or paused, and close enough.
const barHolds = (bar: Bar, segment: Segment, now: number, playing: boolean) => {
  if ((bar.ms !== null) !== playing) return false;
  const shown = bar.ms ? bar.from * Math.max(0, 1 - (performance.now() - bar.at) / bar.ms) : bar.from;
  return Math.abs(shown - remaining(segment, now)) * (segment.end - segment.start) <= BAR_TOLERANCE_S;
};

// One toast per scene, changed in place as it goes on, with "Adjust" offered once. Blur, blackout,
// mute: "Blurring a … scene" [Stop], then the question or a short note. Skip: "Skipped a … scene"
// [Watch it]; nothing was seen, so it's asked about only after "Watch it".
export const createSceneToasts = (playback: Playback) => {
  // By scene key: the scene as last seen, its toast, and what that shows.
  const byScene = new Map<string, { segment: Segment; id: string; message: string; bar: Bar }>();

  // The toast to `message`, with its bar corrected if it's off; nothing at all if neither changed, so
  // a pass doesn't redraw it.
  const show = (segment: Segment, now: number, message: string, buttons: { action?: ToastAction }) => {
    const entry = byScene.get(segment.key);
    if (!entry) return;
    const bar = barHolds(entry.bar, segment, now, playback.playing()) ? entry.bar : barOf(segment, now, playback);
    byScene.set(segment.key, { ...entry, segment, message, bar });
    if (message !== entry.message || bar !== entry.bar) toast.update(entry.id, { message, buttons, bar });
  };

  const close = (segment: Segment) => {
    const entry = byScene.get(segment.key);
    if (!entry) return;
    toast.close(entry.id);
    byScene.delete(segment.key);
  };

  const notifySkipped = (segment: Segment, onWatch: () => void, fix: () => void) =>
    toast.info(`Skipped ${aScene(segment.severity)}`, {
      action: { label: "Watch it", onClick: onWatch },
      fix,
      // "Watch it" is only offered here.
      duration: LAST_CHANCE_MS,
    });

  // While a blur, blackout or mute is on: only "Stop". "Adjust" comes once, when the scene ends (in
  // the question, or the closing note). `announce`: may open a new toast (not for a change).
  const notifyActive = (segment: Segment, now: number, onStop: () => void, announce: boolean) => {
    const action = currentConfig().severities[segment.severity].action;
    const message = `${ACTIONS[action].verb} ${aScene(segment.severity)}`;
    const stop = { label: "Stop", onClick: onStop };
    // Also turns a "Showing" toast back when a rewind filters the scene again.
    if (byScene.has(segment.key)) return show(segment, now, message, { action: stop });
    if (!announce) return;
    const bar = barOf(segment, now, playback);
    byScene.set(segment.key, { segment, message, bar, id: toast.info(message, { action: stop, bar }) });
  };

  // "Stop": the same toast, now saying the scene is showing; it becomes the question when it ends.
  const notifyShowing = (segment: Segment, now: number) => show(segment, now, `Showing ${aScene(segment.severity)}`, {});

  // The video paused, played or changed speed: each bar stands still or drains again from where it is.
  const sync = (now: number) => {
    for (const [key, entry] of byScene) {
      if (barHolds(entry.bar, entry.segment, now, playback.playing())) continue;
      const bar = barOf(entry.segment, now, playback);
      byScene.set(key, { ...entry, bar });
      toast.update(entry.id, { bar });
    }
  };

  // The scene has ended: hands its toast over (to become a question or a closing note), forgetting it.
  const take = (segment: Segment) => {
    const entry = byScene.get(segment.key);
    byScene.delete(segment.key);
    return entry?.id;
  };

  // Closes the toasts of scenes the viewer moved away from (a seek or a rewind), keeping those still
  // playing (`keep`) and those that ended, which the caller hands on with `take`.
  const closeLeft = (keep: Set<string>, now: number) => {
    for (const { segment } of [...byScene.values()]) {
      if (!keep.has(segment.key) && now < segment.end) close(segment);
    }
  };

  const ended = (now: number) => [...byScene.values()].map((entry) => entry.segment).filter((s) => now >= s.end);

  return {
    notifySkipped,
    notifyActive,
    notifyShowing,
    sync,
    take,
    ended,
    close,
    closeLeft,
    closeAll: () => [...byScene.values()].forEach((entry) => close(entry.segment)),
  };
};

// Opens the scene manager on the scene, to fix its timing. No vote: the editor saves the viewer's own.
const fixTiming = (segment: Segment, platform: Platform, scenes: SceneStore, onAnswered: () => void) => () => {
  onAnswered();
  openSceneManager({ platform, scenes, edit: segment.key });
};

// A shared answer, saved at once so the thanks is true; a failed save shows its own error instead.
const thankOnceSaved = (scenes: SceneStore, message: string) => void scenes.flush().then((saved) => saved && toast.success(message));

// Asks about a scene the viewer saw or heard; any answer stops a rewatch asking again. `id`: the
// scene's own toast, which becomes the question (otherwise a new one).
export const askAboutScene = (
  segment: Segment,
  platform: Platform,
  scenes: SceneStore,
  onAnswered: (segment: Segment) => void,
  id?: string,
) => {
  const { label, description } = SEVERITY_LABELS[segment.severity];
  // Short, with what the severity means on its own line: in brackets, the sentence broke mid-phrase.
  const message = `Was that scene ${label.toLowerCase()}?`;
  let toastId = id ?? "";
  const answered = () => {
    onAnswered(segment);
    toast.close(toastId);
  };
  const share = (vote: () => boolean) => () => {
    answered();
    if (vote()) thankOnceSaved(scenes, "Thanks, your answer is shared");
  };
  // "No": what it was instead. Nothing sexual votes against the scene; another severity reports it at
  // that one, which votes against this one (as a severity fix in the editor does). No countdown: they're
  // choosing; ✕ still closes it.
  const whatWasIt = () => {
    onAnswered(segment);
    const others = ([1, 2, 3] as const).filter((s) => s !== segment.severity);
    toast.become(
      toastId,
      {
        tone: "info",
        isQuestion: true,
        message: "What was it?",
        buttons: {
          actions: [
            { label: "Nothing sexual", onClick: share(() => scenes.downvote(segment)) },
            ...others.map((severity) => ({
              label: SEVERITY_LABELS[severity].label,
              severity,
              onClick: share(() => scenes.upvote({ start: segment.start, end: segment.end, severity }, { replaces: segment })),
            })),
          ],
        },
      },
      null,
    );
  };
  // Dismissive left, affirmative right.
  const actions: ToastAction[] = [
    { label: "No", onClick: whatWasIt },
    // No vote: just stops this scene being asked about again.
    { label: "Not sure", onClick: answered },
    { label: "Yes", onClick: share(() => scenes.upvote(segment, { replaces: segment })) },
  ];
  const fix = fixTiming(segment, platform, scenes, answered);
  if (id) toast.become(id, { tone: "info", message, detail: description, buttons: { actions }, fix, isQuestion: true }, LAST_CHANCE_MS);
  else toastId = toast.question(message, actions, { detail: description, fix });
};

// A scene ended with no question to ask (prompts off, or the viewer's own scene): its toast stays a
// moment as a note with "Adjust", then closes. `done`: what happened ("Blurred", "Showed").
export const noteFiltered = (segment: Segment, id: string, done: string, fix: () => void) =>
  toast.become(id, { tone: "info", message: `${done} ${aScene(segment.severity)}`, buttons: {}, fix }, STANDARD_MS);

// The seconds the viewer skipped: what the skip toast counts.
const skipped = (skip: Skip) => `**${Math.round(skip.jumped)} s**`;

// The skip question, from the viewer's first jump past something themselves: one tap, No or the severity, which
// reports the stretch they skipped, shared, as "Yes" after a scene does. The jumps that follow on update the same
// toast in place, counting up, so it reads as one skip growing, never a new question: before an answer the
// question (its countdown starting over), after one the report itself and its thanks.
export const askAboutSkip = (first: Skip, scenes: SceneStore): SkipAsk => {
  let skip = first;
  let id = "";
  let answered: { severity: Severity; thanks: string | null } | null = null;
  // The question, then how much was skipped, muted beside it and counting up as the jumps follow on.
  const QUESTION = "Did you skip a sexual scene?";
  const seconds = () => `${Math.round(skip.jumped)} s`;
  // Saved at once, so the thanks is true; a failed save shows its own error instead.
  const share = () => {
    if (!answered) return;
    const { severity } = answered;
    // Replaces their report of the shorter stretch: an own upvote it overlaps at that severity.
    if (!scenes.upvote({ start: skip.start, end: skip.end, severity })) return;
    void scenes.flush().then((saved) => {
      if (saved && answered)
        answered.thanks = toast.success(`Shared: ${skipped(skip)}, ${SEVERITY_LABELS[severity].label.toLowerCase()}`, {
          replaces: answered.thanks,
        });
    });
  };
  const actions: ToastAction[] = [
    { label: "No", onClick: () => toast.close(id) },
    ...([1, 2, 3] as const).map((severity) => ({
      label: SEVERITY_LABELS[severity].label,
      key: String(severity),
      severity,
      onClick: () => {
        toast.close(id);
        answered = { severity, thanks: null };
        share();
      },
    })),
  ];
  id = toast.question(QUESTION, actions, { aside: seconds() });
  return {
    extend: (next) => {
      skip = next;
      if (answered) return share();
      // Nothing if it was dismissed or ran out (become finds no toast).
      toast.become(id, { tone: "info", isQuestion: true, message: QUESTION, aside: seconds(), buttons: { actions } }, LAST_CHANCE_MS);
    },
    close: () => {
      if (!answered) toast.close(id);
    },
    open: () => !answered && toast.isOpen(id),
  };
};
