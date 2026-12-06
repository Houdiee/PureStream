import { LOG_ENTRIES } from "./messaging";
import { Result } from "neverthrow";
import { getItem, removeItem, sendMessage, setItem } from "./io";

// Logs go to the console and to a size-capped history in storage, which the popup exports as text
// so a user can hand over logs without opening DevTools.

type LogLevel = "info" | "warn" | "error";

export type LogEntry = {
  timestamp: number;
  level: LogLevel;
  namespace: string;
  args: unknown[];
};

const LOGS_KEY = "local:debugLogs";
const MAX_ENTRIES = 2000;

// Only the background writes the stored log, so two contexts flushing at once can't clobber each
// other. Set explicitly: Firefox's MV2 background page has a `window` too.
let isBackground = false;

export const markBackgroundContext = () => {
  isBackground = true;
};

// Writes run one after another: two overlapping read-modify-writes would drop a batch.
let persisting: Promise<unknown> = Promise.resolve();
const persist = (entries: LogEntry[]) =>
  (persisting = persisting.then(() =>
    getItem<LogEntry[]>(LOGS_KEY)
      .andThen((existing) => setItem(LOGS_KEY, [...(existing ?? []), ...entries].slice(-MAX_ENTRIES)))
      .orTee((error) => console.error("[PureStream/logger] persisting logs failed", error)),
  ));

// A new build: an earlier one's logs would only mislead. Queued like a write, so none lands in between.
export const clearLogs = () =>
  (persisting = persisting.then(() =>
    removeItem(LOGS_KEY).orTee((error) => console.error("[PureStream/logger] clearing logs failed", error)),
  ));

// Flushed on the next microtask, so a burst of log calls is one write or message.
let pending: LogEntry[] = [];
let flushScheduled = false;

const flush = async () => {
  if (pending.length === 0) return;
  const toFlush = pending;
  pending = [];
  if (isBackground) {
    await persist(toFlush);
  } else {
    await sendMessage({ type: LOG_ENTRIES, arg: toFlush });
  }
};

// Kept as text from the moment it's logged: messages and storage carry JSON, where an Error would become {} and a
// value JSON can't hold (a cycle) would fail its whole batch.
const record = (namespace: string, level: LogLevel, args: unknown[]) => {
  pending.push({ timestamp: Date.now(), level, namespace, args: args.map(formatArg) });
  if (!flushScheduled) {
    flushScheduled = true;
    queueMicrotask(() => {
      flushScheduled = false;
      void flush();
    });
  }
  const consoleFn = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  consoleFn(`[PureStream/${namespace}]`, ...args);
};

type Logger = {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
};

export const createLogger = (namespace: string): Logger => ({
  info: (...args: unknown[]) => record(namespace, "info", args),
  warn: (...args: unknown[]) => record(namespace, "warn", args),
  error: (...args: unknown[]) => record(namespace, "error", args),
});

// The background's handler for LOG_ENTRIES.
export const persistRelayedLogEntries = (entries: LogEntry[]) => persist(entries);

// Logged values can be anything, including what JSON.stringify throws on (a cycle, a BigInt).
const stringify = Result.fromThrowable((value: unknown, replacer: (key: string, value: unknown) => unknown) =>
  JSON.stringify(value, replacer),
);

// An Error's name, message and stack, which JSON.stringify leaves out.
const errorAwareReplacer = (_key: string, value: unknown) => {
  if (value && typeof value === "object" && "message" in value && "name" in value) {
    const err = value as { name: unknown; message: unknown; stack?: unknown };
    return { name: err.name, message: err.message, stack: err.stack };
  }
  return value;
};

const formatArg = (arg: unknown): string => (typeof arg === "string" ? arg : stringify(arg, errorAwareReplacer).unwrapOr(String(arg)));

const formatEntry = (entry: LogEntry): string =>
  `[${new Date(entry.timestamp).toISOString()}] [${entry.level.toUpperCase()}] [${entry.namespace}] ${entry.args.map(formatArg).join(" ")}`;

// What "Copy logs" gives: which version wrote them, then every entry. Flushes only this context's pending entries;
// another context's relay may still be in flight.
export const getLogsText = async (): Promise<string> => {
  await flush();
  const entries = (await getItem<LogEntry[]>(LOGS_KEY).unwrapOr(null)) ?? [];
  return [`PureStream ${browser.runtime.getManifest().version}`, ...entries.map(formatEntry)].join("\n");
};
