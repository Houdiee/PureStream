import { type Platform, defaults, titleFrom, defaultForceHover, listingFromLine, isTitleOnly, secondsFrom } from "./platform";

// "S4 E1 MAKING THE WORLD A BETTER PLACE" (confirmed live): the episode title follows the numbers.
const EPISODE = /S(?<season>\d+)\s+E(?<episode>\d+)(?:\s+(?<episodeTitle>.+))?/;

export const primevideo = {
  ...defaults,
  name: "primevideo",
  ads: {
    kind: "detected",
    // "Ad" and the break's time left, gone about 1.6 s after "0:01" (live).
    playing: () => document.querySelector(".atvwebplayersdk-ad-timer-remaining-time") !== null,
    // Elapsed time with hours, "0:00:14", ads left out, rounded to the nearest second (live: offsets of
    // 0.11–0.28 s with no ad before).
    contentClock: {
      kind: "onScreen",
      counts: "up",
      rounds: "nearest",
      read: () => secondsFrom(document.querySelector("#atvwebplayersdk-time-indicator")),
    },
  },
  // Its overlay, title and clock included, unmounts while not hovered (live).
  forceHover: defaultForceHover,
  getListing: () => {
    const title = document.querySelector(".atvwebplayersdk-title-text:not(:empty)");
    // The title's grandparent holds the title and, for a show, its episode line (confirmed live).
    const block = title?.parentElement?.parentElement ?? null;
    return listingFromLine(titleFrom(title), document.querySelector(".atvwebplayersdk-episode-info"), EPISODE, isTitleOnly(title, block));
  },
} satisfies Platform;
