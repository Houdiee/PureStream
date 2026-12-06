// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { crunchyroll } from "../../src/platforms/crunchyroll";
import { tagOf } from "./tag-of";

// A watch page's data as Crunchyroll fills it in (live), for the video at `/watch/<id>`.
const page = (id: string, episode: { name: string; series: string; season: number }) => {
  window.history.pushState({}, "", `/watch/${id}/slug`);
  const data = [
    {
      "@type": "TVEpisode",
      "@id": `https://www.crunchyroll.com/watch/${id}/slug`,
      name: episode.name,
      partOfSeason: { "@type": "TVSeason", name: episode.name.split(" | ")[0], seasonNumber: episode.season },
      partOfSeries: { "@type": "TVSeries", name: episode.series },
    },
    { "@type": "BreadcrumbList" },
  ];
  document.head.innerHTML = data.map((d) => `<script type="application/ld+json">${JSON.stringify(d)}</script>`).join("");
};

afterEach(() => {
  document.head.innerHTML = "";
});

describe("what's playing, from the page's data", () => {
  it.each([
    [
      "a season named by number",
      { name: "Season 2 | E1 - Shall We Go, Then?", series: "Frieren: Beyond Journey's End", season: 2 },
      { kind: "show", title: "Frieren: Beyond Journey's End", season: 2, episode: 1, episodeTitle: "Shall We Go, Then?" },
    ],
    [
      "a season named by its arc, at the site's own number",
      {
        name: "Demon Slayer: Kimetsu no Yaiba Mugen Train Arc | E1 - Flame Hashira Kyojuro Rengoku",
        series: "Demon Slayer: Kimetsu no Yaiba",
        season: 4,
      },
      { kind: "show", title: "Demon Slayer: Kimetsu no Yaiba", season: 4, episode: 1, episodeTitle: "Flame Hashira Kyojuro Rengoku" },
    ],
    ["a movie (its name twice)", { name: "Suzume | Suzume", series: "Suzume", season: 0 }, { kind: "movie", title: "Suzume" }],
  ])("reads %s", (_name, episode, expected) => {
    page("G9DUE5QMW", episode);
    expect(crunchyroll.getListing()._unsafeUnwrap()).toEqual(expected);
  });

  it("reads nothing from another video's data (the previous episode's, still on the page)", () => {
    page("G9DUE5QMW", { name: "Season 1 | E2 - It Didn't Have to Be Magic...", series: "Frieren: Beyond Journey's End", season: 1 });
    window.history.pushState({}, "", "/watch/GX9UQJGWD/killing-magic");
    expect(tagOf(crunchyroll.getListing())).toBe("PlatformError::TitleNotFound");
  });

  it("reads episodic text it can't parse as unreadable, never a movie", () => {
    page("G9DUE5QMW", { name: "Season 1 | E12.5 - Recap", series: "Frieren: Beyond Journey's End", season: 1 });
    expect(tagOf(crunchyroll.getListing())).toBe("PlatformError::EpisodeUnreadable");
  });
});
