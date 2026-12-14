import { err, ok, okAsync, ResultAsync } from "neverthrow";
import { deleteAt, FetchErr, getJson, putJson } from "./client";
import { normalizeTitle, type OwnReports, type Range, roundRange, type ViewingContext } from "../model";

// The body of GET …/segments: community segments from everyone else's reports, plus the requester's
// own reports that apply.
type SegmentsResponse = { segments: Range[]; own: OwnReports };

// The listing as query parameters (the API's parseListing). The platform decides whether
// another site's reports need an episode title.
const listingParams = (context: ViewingContext) => {
  const searchParams = new URLSearchParams({ platform: context.platform, title: context.title });
  if (context.kind === "show") {
    searchParams.set("season", String(context.season));
    searchParams.set("episode", String(context.episode));
    if (context.episodeTitle) searchParams.set("episode_title", context.episodeTitle);
  }
  return searchParams;
};

// One listing's requests, each after the last has answered. The background outlives the page, so a save sent as the
// page closes still goes out after the one before it; and fetching waits for a save on its way, so it never reads
// the viewer's reports from before it (a later save replaces them all, and would drop the one missed). Queued by the
// episode on its site, not by its episode title, which a site can show and then hide between two reads.
const queues = new Map<string, Promise<unknown>>();
const inTurn = <T, E>(context: ViewingContext, request: () => ResultAsync<T, E>): ResultAsync<T, E> => {
  const episode = context.kind === "show" ? `${context.season}:${context.episode}` : "";
  const key = [context.platform, context.kind, normalizeTitle(context.title), episode].join("|");
  const answered = (queues.get(key) ?? Promise.resolve()).then(request);
  const done: Promise<void> = answered.then(() => {
    if (queues.get(key) === done) queues.delete(key);
  });
  queues.set(key, done);
  return new ResultAsync(answered);
};

// "Delete my data" (deleteMyData): requests asked meanwhile wait for it, and a save asked before it finished is dropped,
// so the deleted reports never come back under the viewer's new ID.
let deleting: Promise<unknown> = Promise.resolve();
let deletions = 0;
const afterDeleting = <T, E>(request: () => ResultAsync<T, E>) => ResultAsync.fromSafePromise(deleting).andThen(request);

// A reply of another shape (a proxy's page, an API that changed) is an error, never scenes that throw later.
const isRange = (r: unknown) =>
  typeof r === "object" && r !== null && ["start", "end", "severity"].every((k) => typeof (r as Record<string, unknown>)[k] === "number");
const isSegmentsResponse = (body: unknown): body is SegmentsResponse => {
  const reply = body as Partial<SegmentsResponse> | null;
  return (
    !!reply &&
    Array.isArray(reply.segments) &&
    reply.segments.every(isRange) &&
    Array.isArray(reply.own?.upvotes) &&
    reply.own.upvotes.every(isRange) &&
    Array.isArray(reply.own?.downvotes) &&
    reply.own.downvotes.every(isRange)
  );
};

const getSegments = (context: ViewingContext) =>
  inTurn(context, () =>
    afterDeleting(() =>
      getJson<unknown>(`listings/${context.kind}/segments`, listingParams(context)).andThen((body) =>
        isSegmentsResponse(body) ? ok(body) : err(FetchErr.JsonParse("not the segments reply")),
      ),
    ),
  );

// Replaces the viewer's reports for what they're watching.
const putReports = ({ context, reports }: { context: ViewingContext; reports: OwnReports }) => {
  const asked = deletions;
  return inTurn(context, () =>
    afterDeleting(() =>
      asked === deletions
        ? putJson(`listings/${context.kind}/reports`, listingParams(context), {
            upvotes: reports.upvotes.map(roundRange),
            downvotes: reports.downvotes.map(roundRange),
          })
        : okAsync(undefined),
    ),
  );
};

// Every report the viewer made, on every listing, once the requests already on their way have answered; then
// `forget` (the browser's data, the tabs' scenes) before the requests held meanwhile go on. A failure deletes nothing
// more and drops nothing.
export const deleteMyData = <E>(forget: () => ResultAsync<void, E>) => {
  const inFlight = Promise.allSettled([...queues.values()]);
  const done = ResultAsync.fromSafePromise(inFlight)
    .andThen(() => deleteAt("reports"))
    .andThen(forget)
    .map(() => {
      deletions++;
    });
  deleting = Promise.resolve(done);
  return done;
};

// Every API call the background makes for other contexts, by message type.
export const apiHandlers = {
  GET_SEGMENTS: getSegments,
  PUT_REPORTS: putReports,
};

export type ApiHandlers = typeof apiHandlers;
