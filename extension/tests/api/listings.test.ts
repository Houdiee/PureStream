import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { okAsync } from "neverthrow";
import { apiHandlers, deleteMyData } from "../../src/api/listings";
import type { OwnReports, ViewingContext } from "../../src/model";

// The requests the API's end-to-end test sends and the replies it checks (api/cmd/api/api_test.go), so the
// two halves agree on the listing's query, the bodies and the reply.
type Example = {
  context: ViewingContext;
  reports: OwnReports;
  put: { path: string; body: OwnReports };
  get: { path: string; reply: { segments: unknown[]; own: OwnReports } };
};
// `headers`: what every request carries, with example values.
// `deleteAll`: "Delete my data".
const contract: { headers: Record<string, string>; deleteAll: { path: string }; examples: Record<string, Example> } = JSON.parse(
  readFileSync(new URL("../../../api/cmd/api/testdata/contract.json", import.meta.url), "utf8"),
);
// The forms the API accepts (api/internal/report/report.go): a lowercase UUID, and a manifest version.
const HEADER_FORMS: Record<string, RegExp> = {
  "X-Reporter-Id": /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  "X-PureStream-Version": /^(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){0,3}$/,
};

// The API, answering `reply`; each request kept.
const api = (reply: unknown = null) => {
  const requests: { path: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    requests.push({ path: `${url.pathname}${url.search}`, init });
    return reply === null ? new Response(null, { status: 204 }) : Response.json(reply);
  });
  return requests;
};
afterEach(() => vi.unstubAllGlobals());

// Every header the API expects, each in a form it accepts; the version is the manifest's.
const expectHeaders = (init: RequestInit) => {
  const headers = init.headers as Record<string, string>;
  for (const [name, form] of Object.entries(HEADER_FORMS)) expect(headers[name]).toMatch(form);
  expect(headers["X-PureStream-Version"]).toBe(browser.runtime.getManifest().version);
};

it("knows every header the API expects, and each example is a form it accepts", () => {
  expect(Object.keys(contract.headers).sort()).toEqual(Object.keys(HEADER_FORMS).sort());
  for (const [name, value] of Object.entries(contract.headers)) expect(value).toMatch(HEADER_FORMS[name]!);
});

describe.each(Object.entries(contract.examples))("what the API expects, a %s", (_kind, example) => {
  it("saves the viewer's reports with the listing's query, to the hundredth", async () => {
    const requests = api();
    expect((await apiHandlers.PUT_REPORTS({ context: example.context, reports: example.reports })).isOk()).toBe(true);
    expect(requests).toHaveLength(1);
    const [{ path, init }] = requests as [(typeof requests)[number]];
    expect(path).toBe(example.put.path);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual(example.put.body);
    expectHeaders(init);
  });

  it("asks for the scenes with the same query, and reads the reply", async () => {
    const requests = api(example.get.reply);
    const reply = await apiHandlers.GET_SEGMENTS(example.context);
    expect(requests.map((r) => r.path)).toEqual([example.get.path]);
    expectHeaders(requests[0]!.init);
    expect(reply._unsafeUnwrap()).toEqual(example.get.reply);
  });
});

it.each([
  ["the same listing", {}],
  ["the episode title gone since the save", { episodeTitle: undefined }],
])("runs one episode's requests in turn: fetching waits for a save still on its way (%s)", async (_name, change) => {
  const order: string[] = [];
  let answerSave = () => {};
  vi.stubGlobal("fetch", async (_url: URL, init: RequestInit) => {
    const method = init.method ?? "GET";
    order.push(method);
    if (method !== "PUT") return Response.json({ segments: [], own: { upvotes: [], downvotes: [] } });
    await new Promise<void>((resolve) => (answerSave = resolve));
    return new Response(null, { status: 204 });
  });
  const context: ViewingContext = { platform: "netflix", kind: "show", title: "Show", season: 1, episode: 2, episodeTitle: "Pilot" };
  const saved = apiHandlers.PUT_REPORTS({ context, reports: { upvotes: [], downvotes: [] } });
  const fetched = apiHandlers.GET_SEGMENTS({ ...context, ...change });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(order).toEqual(["PUT"]);
  answerSave();
  expect((await saved).isOk() && (await fetched).isOk()).toBe(true);
  expect(order).toEqual(["PUT", "GET"]);
});

describe("deleting the viewer's data", () => {
  const { context, reports } = Object.values(contract.examples)[0]!;
  // Every request in order; the DELETE answers when `answer` is called, with `status`.
  const held = (status: number) => {
    const order: string[] = [];
    let answer = () => {};
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      const method = init.method ?? "GET";
      order.push(method === "DELETE" ? `DELETE ${url.pathname}` : method);
      expectHeaders(init);
      if (method === "DELETE") await new Promise<void>((resolve) => (answer = resolve));
      if (method === "GET") return Response.json({ segments: [], own: { upvotes: [], downvotes: [] } });
      return new Response(null, { status: method === "DELETE" ? status : 204 });
    });
    return { order, answer: () => answer() };
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("deletes everything with the contract's request, then forgets, then lets a held fetch go; a save asked meanwhile is dropped", async () => {
    const { order, answer } = held(204);
    const deleted = deleteMyData(() => okAsync(void order.push("forget")));
    await tick();
    const saved = apiHandlers.PUT_REPORTS({ context, reports });
    const fetched = apiHandlers.GET_SEGMENTS(context);
    await tick();
    answer();
    expect((await deleted).isOk() && (await saved).isOk() && (await fetched).isOk()).toBe(true);
    expect(order).toEqual([`DELETE ${contract.deleteAll.path}`, "forget", "GET"]);
  });

  it("drops nothing when the server refuses: the save asked meanwhile still goes", async () => {
    const { order, answer } = held(500);
    const forget = vi.fn(() => okAsync(undefined));
    const deleted = deleteMyData(forget);
    await tick();
    const saved = apiHandlers.PUT_REPORTS({ context, reports });
    await tick();
    answer();
    expect((await deleted).isErr()).toBe(true);
    expect((await saved).isOk()).toBe(true);
    expect(forget).not.toHaveBeenCalled();
    expect(order).toEqual([`DELETE ${contract.deleteAll.path}`, "PUT"]);
  });
});

it("takes a reply of another shape as an error, never as scenes", async () => {
  api({ error: "a proxy's page" });
  const { context } = Object.values(contract.examples)[0]!;
  expect((await apiHandlers.GET_SEGMENTS(context))._unsafeUnwrapErr().tag).toBe("FetchError::JsonParse");
});

it.each([
  [
    "the API's own refusal",
    new Response("Invalid title", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } }),
    "Invalid title",
  ],
  [
    "a proxy's error page",
    new Response("<html><body>Bad gateway</body></html>", { status: 502, headers: { "Content-Type": "text/html" } }),
    undefined,
  ],
])("shows %s's text only when it's short plain text", async (_name, reply, message) => {
  vi.stubGlobal("fetch", async () => reply);
  const { context } = Object.values(contract.examples)[0]!;
  expect((await apiHandlers.GET_SEGMENTS(context))._unsafeUnwrapErr()).toMatchObject({ tag: "FetchError::BadResponse", message });
});
