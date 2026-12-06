import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appliesTo, decodeShare, encodeShare, SHARE_URL, type Share } from "../../src/share/link";
import type { Range, Severity } from "../../src/model";

const r = (start: number, end: number, severity: Severity): Range => ({ start, end, severity });
// The episode titles both halves' rule is tested on (the API's in internal/listing/listing_test.go).
const episodeTitles = JSON.parse(readFileSync(new URL("../../../api/cmd/api/testdata/episode-titles.json", import.meta.url), "utf8")) as {
  generic: string[];
  real: string[];
};
const share: Share = {
  context: { platform: "netflix", kind: "show", title: "Night Harbor", season: 2, episode: 5, episodeTitle: "The Crossing" },
  scenes: [r(300.25, 340, 3), r(900, 930, 1)],
};

// Builds a link the way a hand-made or damaged one would be: any JSON, compressed as links are.
const linkFor = async (wire: unknown) => {
  const bytes = new Uint8Array(
    await new Response(new Blob([JSON.stringify(wire)]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer(),
  );
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
};
const valid = { v: 1, l: { p: "netflix", k: "movie", t: "Film" }, s: [[10, 20, 3]] };
const rejects = async (hash: string) => expect((await decodeShare(hash)).isErr()).toBe(true);

describe("a share link", () => {
  it("carries a title and its scenes there and back", async () => {
    const link = (await encodeShare(share))._unsafeUnwrap();
    expect(link.startsWith(`${SHARE_URL}#`)).toBe(true);
    expect((await decodeShare(new URL(link).hash))._unsafeUnwrap()).toEqual(share);
  });

  it("carries a movie without season or episode", async () => {
    const movie: Share = { context: { platform: "primevideo", kind: "movie", title: "Film" }, scenes: share.scenes };
    const link = (await encodeShare(movie))._unsafeUnwrap();
    expect((await decodeShare(new URL(link).hash))._unsafeUnwrap()).toEqual(movie);
  });

  it("isn't made when a recipient would read it as damaged (a title past the limit)", async () => {
    const long: Share = { ...share, context: { ...share.context, title: "A".repeat(201) } };
    expect((await encodeShare(long)).isErr()).toBe(true);
  });

  it("stays short enough to send anywhere with 30 scenes", async () => {
    const many: Share = {
      ...share,
      scenes: Array.from({ length: 30 }, (_, i) => r(i * 97.13, i * 97.13 + 41.5, 3)),
    };
    expect((await encodeShare(many))._unsafeUnwrap().length).toBeLessThan(1000);
  });

  it("cuts a scene longer than a report may be, as saving does", async () => {
    const decoded = (await decodeShare(await linkFor({ ...valid, s: [[0, 5000, 3]] })))._unsafeUnwrap();
    expect(decoded.scenes).toEqual([r(0, 600, 3)]);
  });

  it.each([
    ["nothing", ""],
    ["not base64", "#!!!"],
    ["not compressed", "#aGVsbG8"],
  ])("rejects %s", async (_name, hash) => rejects(hash));

  it.each([
    ["another version", { ...valid, v: 2 }],
    ["an unknown site", { ...valid, l: { ...valid.l, p: "youtube" } }],
    ["an empty title", { ...valid, l: { ...valid.l, t: " " } }],
    ["a show without its episode", { ...valid, l: { p: "netflix", k: "show", t: "Show", s: 1 } }],
    ["a movie with a season", { ...valid, l: { ...valid.l, s: 1 } }],
    ["no scenes list", { v: 1, l: valid.l }],
    ["a scene that ends before it starts", { ...valid, s: [[20, 10, 3]] }],
    ["a severity of 4", { ...valid, s: [[10, 20, 4]] }],
    ["a negative start", { ...valid, s: [[-5, 10, 1]] }],
    ["a scene with a fourth number", { ...valid, s: [[10, 20, 3, 2]] }],
    ["more scenes than a link may hold", { ...valid, s: Array.from({ length: 201 }, (_, i) => [i, i + 1, 1]) }],
    ["a link that unpacks past the limit", { ...valid, padding: "x".repeat(300_000) }],
  ])("rejects %s", async (_name, wire) => rejects(await linkFor(wire)));
});

describe("whether a link is for what's playing", () => {
  const show = { platform: "netflix", kind: "show", title: "Night Harbor", season: 2, episode: 5, episodeTitle: "The Crossing" } as const;
  const movie = { platform: "netflix", kind: "movie", title: "Red Notice" } as const;

  it.each([
    ["the same episode", show, show, true],
    ["another episode", show, { ...show, episode: 6 }, false],
    ["another show", show, { ...show, title: "Day Harbor" }, false],
    ["the title written differently", show, { ...show, title: "NIGHT  HARBOR!" }, true],
    ["the same site, one side without an episode title", show, { ...show, episodeTitle: undefined }, true],
    ["the same site, episode titles that disagree", show, { ...show, episodeTitle: "The Return" }, false],
    ["another site, the same episode title", show, { ...show, platform: "primevideo" }, true],
    [
      "another site, only a generic episode title",
      { ...show, episodeTitle: "Episode 5" },
      { ...show, platform: "primevideo", episodeTitle: "Episode 5" },
      false,
    ],
    ["another site, no episode title", { ...show, episodeTitle: undefined }, { ...show, platform: "primevideo" }, false],
    // A generic title is no help across sites; a real one is.
    ...episodeTitles.generic.map(
      (title) =>
        [
          `another site, a generic "${title}"`,
          { ...show, episodeTitle: title },
          { ...show, platform: "primevideo", episodeTitle: title },
          false,
        ] as const,
    ),
    ...episodeTitles.real.map(
      (title) =>
        [
          `another site, a real "${title}"`,
          { ...show, episodeTitle: title },
          { ...show, platform: "primevideo", episodeTitle: title },
          true,
        ] as const,
    ),
    // Numbers of every kind count, as in the API: a sequel written "³" or "Ⅱ" is never the first film.
    ["a superscript number", movie, { ...movie, title: "Red Notice³" }, false],
    ["a Roman numeral", movie, { ...movie, title: "Red Notice Ⅱ" }, false],
    // Lowercased letter by letter, as Go does, so the same title in Greek or Turkish capitals still matches.
    ["Greek capitals", { ...movie, title: "ΟΔΥΣΣΕΥΣ" }, { ...movie, title: "οδυσσευσ" }, true],
    ["a Turkish dotted capital", { ...movie, title: "İstanbul" }, { ...movie, title: "istanbul" }, true],
    ["a movie on another site", movie, { ...movie, platform: "primevideo", title: "RED NOTICE" }, true],
    ["a movie for a show", movie, { ...show, title: "Red Notice" }, false],
  ] as const)("%s", (_name, link, watching, expected) => expect(appliesTo(link, watching)).toBe(expected));
});
