// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { okAsync } from "neverthrow";
import { netflix } from "../../src/platforms/netflix";
import { tagOf } from "./tag-of";

const request = vi.hoisted(() => vi.fn());
vi.mock("../../src/io", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../src/io")>()), request }));

// Netflix reads the listing from its metadata, which can lack what the URL plays.
describe("what's playing, from the metadata", () => {
  const watch = (movieId: number) => window.history.pushState({}, "", `/watch/${movieId}`);
  const respond = (body: unknown) => request.mockReturnValueOnce(okAsync(new Response(JSON.stringify(body))));
  const fetched = () => vi.waitFor(() => expect(tagOf(netflix.getListing())).not.toBe("PlatformError::TitleNotFound"));

  it.each([
    [
      "a show without this episode",
      103,
      { video: { title: "The Mentalist", type: "show", seasons: [{ seq: 1, episodes: [{ id: 999, seq: 1, title: "Pilot" }] }] } },
    ],
    ["no type and no episode", 107, { video: { title: "The Mentalist", seasons: [] } }],
  ])("reads metadata with %s as nothing, never another episode or a movie", async (_name, movieId, body) => {
    watch(movieId);
    respond(body);
    netflix.getListing();
    await fetched();
    expect(netflix.getListing().isErr()).toBe(true);
  });
});
