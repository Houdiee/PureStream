import { Toast } from "@base-ui/react";
import type { Severity } from "./model";

export type ToastTone = "success" | "info" | "warn" | "error";
// `key`: a key that answers too, while the toast is up ("1" for Suggestive).
// `key`: the key that answers it too. `severity`: its dot, as everywhere a severity shows.
export type ToastAction = { label: string; onClick: () => void; key?: string; severity?: Severity };

// Beside the message, one action; or several in a row under it.
type ToastButtons = { action?: ToastAction } | { actions: ToastAction[] };
// Along the bottom: a bar draining from `from` (a share, 0 to 1) at `at` (performance.now()) to empty over
// `ms`, or standing still with `ms` null. `timer`: it's the toast's own countdown, closing it as it empties;
// otherwise the caller drives it with update() and the toast never times out. Null: no bar.
export type ToastBar = { from: number; at: number; ms: number | null; timer?: true } | null;

export type ToastData = {
  message: string;
  // A quieter line under the message (what a severity means).
  detail?: string;
  // A muted word after the message, on its line (the skip question's seconds, counting up).
  aside?: string;
  tone: ToastTone;
  // A question: a question-mark icon instead of the tone's.
  isQuestion?: boolean;
  // An ask for support: a heart instead.
  heart?: boolean;
  buttons: ToastButtons;
  // "Timing off? Adjust", on the message's second line: opens the scene's editor.
  fix?: () => void;
  bar: ToastBar;
};

export const toastManager = Toast.createToastManager<ToastData>();

const NO_TIMEOUT = 2147483647;

// 4 s, or 8 s when the toast is the viewer's only chance (Undo, a question). `duration: null` keeps
// open what needs the viewer.
export const STANDARD_MS = 4000;
export const LAST_CHANCE_MS = 2 * STANDARD_MS;

type ToastOptions = {
  action?: ToastAction;
  fix?: () => void;
  duration?: number | null;
  // A bar the caller drives with update(); a toast with one never times out.
  bar?: NonNullable<ToastBar>;
  // A toast this one takes the place of, if it's still open: changed in place, so two never show at once.
  replaces?: string | null;
};

// Our own timers rather than Base UI's, which pause on hover and focus.
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const schedule = (id: string, ms: number) => {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => toast.close(id), ms),
  );
};

// Each toast's current content, so a partial update (a scene toast's progress) keeps the rest.
const contents = new Map<string, ToastData>();
const show = (id: string, data: ToastData) => {
  contents.set(id, data);
  toastManager.update(id, { data });
};

const timerBar = (ms: number | null): ToastBar => (ms ? { from: 1, at: performance.now(), ms, timer: true } : null);

const add = (tone: ToastTone, message: string, { action, fix, duration, bar: driven, replaces }: ToastOptions = {}) => {
  // An error stays until dismissed: missed, it can mean a report wasn't saved or a scene played.
  const ms = duration !== undefined ? duration : tone === "error" ? null : STANDARD_MS;
  const bar = driven ?? timerBar(ms);
  const data: ToastData = { tone, message, buttons: { action }, fix, bar };
  if (replaces && contents.has(replaces)) {
    clearTimeout(timers.get(replaces));
    timers.delete(replaces);
    show(replaces, data);
    if (bar?.timer && bar.ms) schedule(replaces, bar.ms);
    return replaces;
  }
  const id: string = toastManager.add({ timeout: NO_TIMEOUT, data, onClose: () => forget(id) });
  contents.set(id, data);
  if (bar?.timer && bar.ms) schedule(id, bar.ms);
  return id;
};

// One question at a time: a new one closes the open one, which is lost rather than queued.
let openQuestionId: string | null = null;

// Forgotten once closed, however it closed (its ✕ too), so a toast meant to replace it shows as a new one.
const forget = (id: string) => {
  clearTimeout(timers.get(id));
  timers.delete(id);
  contents.delete(id);
  if (id === openQuestionId) openQuestionId = null;
};

export const toast = {
  success: (message: string, options?: ToastOptions) => add("success", message, options),
  info: (message: string, options?: ToastOptions) => add("info", message, options),
  warn: (message: string, options?: ToastOptions) => add("warn", message, options),
  error: (message: string, options?: ToastOptions) => add("error", message, options),

  // A question with its answers as buttons. Unanswered, it leaves.
  question: (
    message: string,
    actions: ToastAction[],
    {
      tone = "info",
      detail,
      aside,
      heart,
      fix,
    }: { tone?: ToastTone; detail?: string; aside?: string; heart?: boolean; fix?: () => void } = {},
  ) => {
    if (openQuestionId) toast.close(openQuestionId);
    const data: ToastData = {
      tone,
      message,
      detail,
      aside,
      buttons: { actions },
      fix,
      isQuestion: true,
      heart,
      bar: timerBar(LAST_CHANCE_MS),
    };
    const id: string = toastManager.add({ timeout: NO_TIMEOUT, data, onClose: () => forget(id) });
    contents.set(id, data);
    schedule(id, LAST_CHANCE_MS);
    openQuestionId = id;
    return id;
  },

  update: (id: string, changes: Partial<ToastData>) => {
    const current = contents.get(id);
    if (current) show(id, { ...current, ...changes });
  },

  // Turns a toast into its next state in place (a scene toast into its question when the scene ends),
  // so one scene is one toast. Replaces its content and restarts its timer; null keeps it open.
  become: (id: string, data: Omit<ToastData, "bar">, duration: number | null) => {
    if (!contents.has(id)) return;
    clearTimeout(timers.get(id));
    timers.delete(id);
    if (data.isQuestion) {
      if (openQuestionId && openQuestionId !== id) toast.close(openQuestionId);
      openQuestionId = id;
    }
    show(id, { ...data, bar: timerBar(duration) });
    if (duration) schedule(id, duration);
  },

  questionOpen: () => openQuestionId !== null,
  // Still on screen: not closed, by its ✕, its timer or an answer.
  isOpen: (id: string) => contents.has(id),
  anyOpen: () => contents.size > 0,

  // Feedback prompts were turned off.
  closeQuestion: () => {
    if (openQuestionId) toast.close(openQuestionId);
  },

  // Every toast but one, kept for what takes its place.
  closeAllBut: (keep: string | null) => {
    if (!keep || !contents.has(keep)) return toast.close();
    for (const id of [...contents.keys()]) if (id !== keep) toast.close(id);
  },

  close: (id?: string) => {
    toastManager.close(id);
    for (const open of id ? [id] : [...contents.keys()]) forget(open);
  },
};
