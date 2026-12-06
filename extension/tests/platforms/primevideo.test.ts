// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { primevideo } from "../../src/platforms/primevideo";
import { tagOf } from "./tag-of";

// The player's title block as Prime Video draws it (live): the title, and for a show its episode line.
const page = (html: string) => void (document.body.innerHTML = html);
afterEach(() => {
  document.body.innerHTML = "";
});

describe("Prime Video's listing", () => {
  it("reads a show's season, episode and episode title from its episode line", () => {
    page(`<div><div><h1 class="atvwebplayersdk-title-text">Invincible</h1></div>
      <h2 class="atvwebplayersdk-episode-info">S4 E1 MAKING THE WORLD A BETTER PLACE</h2></div>`);
    expect(primevideo.getListing()._unsafeUnwrap()).toEqual({
      kind: "show",
      title: "Invincible",
      season: 4,
      episode: 1,
      episodeTitle: "MAKING THE WORLD A BETTER PLACE",
    });
  });

  it("reads a movie when the title's block holds the title alone", () => {
    page(`<div><div><h1 class="atvwebplayersdk-title-text">Crazy Rich Asians</h1></div></div>`);
    expect(primevideo.getListing()._unsafeUnwrap()).toEqual({ kind: "movie", title: "Crazy Rich Asians" });
  });

  it("reads nothing while the overlay is gone (it unmounts unless hovered), or its title is still empty", () => {
    expect(tagOf(primevideo.getListing())).toBe("PlatformError::TitleNotFound");
    page(`<div><div><h1 class="atvwebplayersdk-title-text"></h1></div></div>`);
    expect(tagOf(primevideo.getListing())).toBe("PlatformError::TitleNotFound");
  });
});
