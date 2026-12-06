// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { appletv } from "../../src/platforms/appletv";
import { tagOf } from "./tag-of";

// The player's metadata as Apple TV shows it (live).
const player = (title: string, line: string) => {
  document.body.innerHTML = `<dialog data-testid="playback-view"><div data-testid="player-metadata-title">${title}</div><span class="subtitle-text">${line}</span></dialog>`;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("what's playing on Apple TV", () => {
  it("reads the show, season, episode and its title", () => {
    player("Nocturne", "S1, E1 · Lazarus, Come Forth!");
    expect(appletv.getListing()._unsafeUnwrap()).toEqual({
      kind: "show",
      title: "Nocturne",
      season: 1,
      episode: 1,
      episodeTitle: "Lazarus, Come Forth!",
    });
  });

  it("never takes an unnumbered line for a movie", () => {
    player("Nocturne", "Special · Behind the Scenes");
    expect(tagOf(appletv.getListing())).toBe("PlatformError::KindUnknown");
  });
});
