import { err, ok, Result, ResultAsync } from "neverthrow";
import type { ApiHandlers } from "./api/listings";
import type { MainWorldScripts } from "./platforms/main-world";
import type { LogEntry } from "./logger";
import type { SessionStatus } from "./session/session";
import { FetchErr, type FetchError } from "./api/client";
import { sendMessage } from "./io";

// Popup → tab.
export const OPEN_REPORT_PANEL = "OPEN_REPORT_PANEL";
export const OPEN_SCENE_MANAGER = "OPEN_SCENE_MANAGER";
export const GET_STATUS = "GET_STATUS";
// Background → tab: "Delete my data" is under way; drop the scenes unsaved.
export const FORGET_SCENES = "FORGET_SCENES";
// Tab → popup, on every status change; carries `status` at the top level.
export const STATUS_CHANGED = "STATUS_CHANGED";

// Content → background: MAIN-world scripts, run in the sender's tab (platforms/main-world.ts).
export const NETFLIX_SEEK = "NETFLIX_SEEK";
export const NETFLIX_PLAYBACK_STATE = "NETFLIX_PLAYBACK_STATE";
export const DISNEYPLUS_PLAYER = "DISNEYPLUS_PLAYER";
export const HBOMAX_PLAYER = "HBOMAX_PLAYER";
export const PARAMOUNTPLUS_PLAYER = "PARAMOUNTPLUS_PLAYER";
export const APPLETV_STREAM = "APPLETV_STREAM";
export const FORCE_HOVER = "FORCE_HOVER";

// Any context → background: log entries to persist.
export const LOG_ENTRIES = "LOG_ENTRIES";
// Popup → background: "Delete my data".
export const DELETE_MY_DATA = "DELETE_MY_DATA";
// The theme page (Chromium) → background: whether the browser's theme is dark, at its start and on every change.
export const THEME_CHANGED = "THEME_CHANGED";

export type ApiArgs = { [K in keyof ApiHandlers]: Parameters<ApiHandlers[K]>[0] };

// One message per registry entry, so a type always comes with its own argument. A script's `args`
// go to executeScript as they are ([] for none: it rejects [undefined]).
export type ApiMessage<K extends keyof ApiArgs = keyof ApiArgs> = { [P in K]: { type: P; arg: ApiArgs[P] } }[K];
export type MainWorldMessage<K extends keyof MainWorldScripts = keyof MainWorldScripts> = {
  [P in K]: { type: P; args: Parameters<MainWorldScripts[P]> };
}[K];

// Popup → tab.
export type TabMessage = { type: typeof OPEN_REPORT_PANEL | typeof OPEN_SCENE_MANAGER | typeof GET_STATUS | typeof FORGET_SCENES };
// Everything sent with runtime.sendMessage: the background and an open popup both hear it.
export type RuntimeMessage =
  | ApiMessage
  | MainWorldMessage
  | { type: typeof LOG_ENTRIES; arg: LogEntry[] }
  | { type: typeof STATUS_CHANGED; status: SessionStatus }
  | { type: typeof THEME_CHANGED; dark: boolean }
  | { type: typeof DELETE_MY_DATA };

// The background's answer to an API call or a MAIN-world script: its Result, made serializable.
type Reply<T, E> = { ok: true; value: T } | { ok: false; error: E };

export const toReply = <T, E>(result: ResultAsync<T, E>): Promise<Reply<T, E>> =>
  result.match(
    (value) => ({ ok: true, value }) as const,
    (error) => ({ ok: false, error }) as const,
  );

// A message listener that answers: its handler's reply (a promise or a value) goes back through `sendResponse`, the
// listener returning true meanwhile. Returning the promise itself is understood only by Firefox and recent Chromium.
export const replying =
  <M, S>(handle: (msg: M, sender: S) => unknown) =>
  (msg: M, sender: S, sendResponse: (reply: unknown) => void) => {
    const reply = handle(msg, sender);
    if (reply === undefined) return;
    void Promise.resolve(reply).then(sendResponse);
    return true;
  };

// A reply back into a Result; no reply at all (the background didn't answer) is an error too.
const fromReply = <T, E, M>(reply: Reply<T, E> | undefined, missing: M): Result<T, E | M> =>
  reply?.ok ? ok(reply.value) : err(reply ? reply.error : missing);

type ApiValue<K extends keyof ApiHandlers> = ReturnType<ApiHandlers[K]> extends ResultAsync<infer T, infer _E> ? T : never;
type ApiFailure<K extends keyof ApiHandlers> = ReturnType<ApiHandlers[K]> extends ResultAsync<infer _T, infer E> ? E : never;

// Calls one of the background's API handlers; argument and result types follow from the handler.
export const toBackground = <K extends keyof ApiArgs>(type: K, arg: ApiArgs[K]) =>
  // Checked for K, then widened: TypeScript can't relate a generic K to the union.
  sendMessage({ type, arg } satisfies ApiMessage<K> as ApiMessage)
    .mapErr(FetchErr.Network)
    .andThen((reply) => fromReply(reply as Reply<ApiValue<K>, ApiFailure<K>> | undefined, FetchErr.Network("no reply")));

// Asks the background to delete the viewer's data (background/delete-data.ts).
export const deleteMyDataInBackground = () =>
  sendMessage({ type: DELETE_MY_DATA })
    .mapErr(FetchErr.Network)
    .andThen((reply) => fromReply(reply as Reply<void, FetchError | unknown> | undefined, FetchErr.Network("no reply")));

// Runs a MAIN-world script in this tab, through the background; argument and result types follow
// from the script.
export const toMainWorld = <K extends keyof MainWorldScripts>(type: K, ...args: Parameters<MainWorldScripts[K]>) =>
  sendMessage({ type, args } satisfies MainWorldMessage<K> as MainWorldMessage).andThen((reply) =>
    fromReply(reply as Reply<Awaited<ReturnType<MainWorldScripts[K]>> | undefined, unknown> | undefined, "no reply"),
  );
