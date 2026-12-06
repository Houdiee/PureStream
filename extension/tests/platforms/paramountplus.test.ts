// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { accountsFor, contentTimeAt, paramountplus, type Stream } from "../../src/platforms/paramountplus";
import { tagOf } from "./tag-of";

// Tulsa King S1 E2 as the player listed it (live): a 2637.674 s video, 2240.655 s of it the episode.
const episode: Stream = {
  breaks: [
    { start: 0, end: 36.91 },
    { start: 866.78, end: 941.81 },
    { start: 1189.23, end: 1309.22 },
    { start: 2067.56, end: 2157.61 },
    { start: 2481.48, end: 2556.51 },
  ],
  length: 2240.655,
};
const duration = 2637.674;

describe("the content's time", () => {
  it.each([
    ["after the pre-roll", 256.84, 219.93],
    ["after a mid-roll", 1111.94, 1000],
  ])("%s", (_name, videoTime, expected) => {
    expect(contentTimeAt(episode, videoTime)).toBeCloseTo(expected, 2);
  });

  it("is unknown in a break, from its first moment", () => {
    expect(contentTimeAt(episode, 866.78)).toBeNaN();
    expect(contentTimeAt(episode, 900)).toBeNaN();
  });

  it("is known only once the breaks and the content make up the whole video", () => {
    expect(accountsFor(episode, duration)).toBe(true);
    // Just ready: no breaks and no length yet (live).
    expect(accountsFor({ breaks: [], length: 0 }, 0)).toBe(false);
    expect(accountsFor({ ...episode, breaks: episode.breaks.slice(1) }, duration)).toBe(false);
  });
});

// A video page's data as Paramount+ gives it (live), at `/<shows|movies>/video/<id>/`.
const page = (path: string, data: object) => {
  window.history.pushState({}, "", path);
  document.head.innerHTML = `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
};
const tulsaKing = (id: string, episodeNumber: string) => ({
  "@type": "TVEpisode",
  "@id": id,
  name: "Center of the Universe",
  episodeNumber,
  partOfSeason: { "@type": "TVSeason", seasonNumber: "1" },
  partOfSeries: { "@type": "TVSeries", name: "Tulsa King" },
});

afterEach(() => {
  document.head.innerHTML = "";
});

describe("what's playing, from the page's data", () => {
  it("reads an episode", () => {
    page("/shows/video/GiT2g10UkndlHlKNrpoKDhW2sqPjGcJm/", tulsaKing("GiT2g10UkndlHlKNrpoKDhW2sqPjGcJm", "2"));
    expect(paramountplus.getListing()._unsafeUnwrap()).toEqual({
      kind: "show",
      title: "Tulsa King",
      season: 1,
      episode: 2,
      episodeTitle: "Center of the Universe",
    });
  });

  it("reads a movie", () => {
    const id = "ALVE01M1ZF14S7EACV603N676QYESZ";
    page(`/movies/video/${id}/`, {
      "@type": "Movie",
      name: "Four Letters of Love",
      mainEntityOfPage: { "@type": "WebPage", "@id": `https://www.paramountplus.com/movies/video/${id}/` },
    });
    expect(paramountplus.getListing()._unsafeUnwrap()).toEqual({ kind: "movie", title: "Four Letters of Love" });
  });

  it("reads nothing from another video's data", () => {
    page("/shows/video/FSRZpAdbqsLk_iwnUjMciqeNxtw_HgaG/", tulsaKing("GiT2g10UkndlHlKNrpoKDhW2sqPjGcJm", "2"));
    expect(tagOf(paramountplus.getListing())).toBe("PlatformError::TitleNotFound");
  });

  it("never takes an episode it can't number for a movie", () => {
    page("/shows/video/GiT2g10UkndlHlKNrpoKDhW2sqPjGcJm/", tulsaKing("GiT2g10UkndlHlKNrpoKDhW2sqPjGcJm", "2.5"));
    expect(tagOf(paramountplus.getListing())).toBe("PlatformError::KindUnknown");
  });
});
