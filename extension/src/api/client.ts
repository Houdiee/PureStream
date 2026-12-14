import { err, ok, okAsync, ResultAsync } from "neverthrow";
import { getReporterId } from "./reporter-id";
import { API_URL } from "../url";
import { readJson, request } from "../io";

export type FetchError =
  | { tag: "FetchError::Network"; cause: unknown }
  | { tag: "FetchError::BadResponse"; status: number; message?: string }
  | { tag: "FetchError::JsonParse"; cause: unknown };

export const FetchErr = {
  Network: (cause: unknown): FetchError => ({ tag: "FetchError::Network", cause }),
  BadResponse: (status: number, message?: string): FetchError => ({ tag: "FetchError::BadResponse", status, message }),
  JsonParse: (cause: unknown): FetchError => ({ tag: "FetchError::JsonParse", cause }),
};

const TIMEOUT_MS = 10_000;

const readText = ResultAsync.fromThrowable((response: Response) => response.text());

const url = (path: string, searchParams: URLSearchParams) => {
  const url = new URL(path, API_URL);
  url.search = searchParams.toString();
  return url;
};

// A non-2xx: the API's own refusal (short plain text) for the toast. Anything else, a proxy's error page say, gives
// only its status.
const MAX_MESSAGE_CHARS = 200;
const rejected = (response: Response) =>
  (response.headers.get("Content-Type")?.startsWith("text/plain") ? readText(response).orElse(() => ok("")) : okAsync(""))
    .map((text) => text.trim())
    .andThen((text) => err(FetchErr.BadResponse(response.status, text && text.length <= MAX_MESSAGE_CHARS ? text : undefined)));

// Tried once (the error toast offers Retry). Every request says which version sent it, so the API can tell
// versions still installed apart, and stores it with what's saved.
const send = (method: "GET" | "PUT" | "DELETE", path: string, searchParams: URLSearchParams, json?: unknown) =>
  getReporterId()
    .andThen((id) =>
      request(url(path, searchParams), {
        method,
        headers: {
          "X-Reporter-Id": id,
          "X-PureStream-Version": browser.runtime.getManifest().version,
          ...(json !== undefined && { "Content-Type": "application/json" }),
        },
        body: json === undefined ? undefined : JSON.stringify(json),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
    )
    .mapErr(FetchErr.Network)
    .andThrough((response) => (response.ok ? ok() : rejected(response)));

export const getJson = <T>(path: string, searchParams: URLSearchParams) =>
  send("GET", path, searchParams).andThen((response) => readJson<T>(response).mapErr(FetchErr.JsonParse));

export const putJson = (path: string, searchParams: URLSearchParams, json: unknown) =>
  send("PUT", path, searchParams, json).map(() => undefined);

export const deleteAt = (path: string) => send("DELETE", path, new URLSearchParams()).map(() => undefined);
