import { err, ok } from "neverthrow";
import { type Platform, PlatformErr, defaults, pageJsonLd, readListing } from "./platform";

// The watch page's own data (JSON-LD, live): the episode ("TVEpisode") with its show (`partOfSeries`),
// its season's number, and a name of "<season's name> | E<n> - <episode title>", or for a movie its name
// twice ("Suzume | Suzume"). og:title's first part is the season's name ("Season 2"), never the show's.
type EpisodeData = {
  "@type"?: string;
  "@id"?: string;
  name?: string;
  partOfSeason?: { seasonNumber?: number };
  partOfSeries?: { name?: string };
};

const watchId = (url: string) => url.match(/\/watch\/([^/?#]+)/)?.[1];

// The episode, only once the data is this page's: the page fills it in after loading.
const episodeData = () => {
  const here = watchId(location.pathname);
  const episode = pageJsonLd<EpisodeData>().find((data) => data?.["@type"] === "TVEpisode");
  return here && episode?.["@id"] && watchId(episode["@id"]) === here ? episode : null;
};

// Its player (Bitmovin, under Crunchyroll's own controls) ignores a seek set on the video: one back never
// loads, one forward waits for the download to get there (live). The timeline seeks through the player on
// mouse up, in its own steps (0.25 s, live), rounded up so a skip lands past its scene.
const seek = (_video: HTMLVideoElement, time: number) => {
  const timeline = document.querySelector<HTMLInputElement>("input.timeline-slider");
  if (!timeline) return;
  const step = Number(timeline.step) || 0;
  timeline.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  timeline.value = String(step ? Math.ceil(time / step) * step : time);
  timeline.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
};

export const crunchyroll = {
  ...defaults,
  name: "crunchyroll",
  timeline: { ...defaults.timeline, seek },
  ads: { kind: "none" },
  getListing: () => {
    const episode = episodeData();
    const title = episode?.partOfSeries?.name?.trim();
    if (!episode?.name || !title) return err(PlatformErr.TitleNotFound());
    const [seasonName = "", ...rest] = episode.name.split(/\s*\|\s*/);
    const after = rest.join(" | ");
    const line = after.match(/^E(?<episode>\d+)(?:\s*-\s*(?<episodeTitle>.+))?$/)?.groups;
    // The site's own number, counting every season in the show's list: specials and movies too (live:
    // Demon Slayer's Mugen Train Arc is season 4).
    const season = episode.partOfSeason?.seasonNumber;
    return readListing({
      title: ok(title),
      show: line && season !== undefined ? { season, episode: parseInt(line.episode!, 10), episodeTitle: line.episodeTitle?.trim() } : null,
      movie: !!after && after.toLowerCase() === seasonName.toLowerCase(),
      episodeText: after,
    });
  },
} satisfies Platform;
