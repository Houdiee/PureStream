// Each site's test titles and what its adapter must read for them (run.ts): an episode, with its length
// as the site plays it, and a movie. The rest is for the extensive tests: the runner serves the scene to
// PureStream in place of the API (and two around the first of the episode's `breaks`), and the default
// settings skip them. `breaks`: where the site plays ads in the content, the same on every load; a site
// whose breaks move gives `adAt` instead, where a seek gets one. `controls`: the site's own back, forward
// and mute, a key (pressed with the player focused) or an element to click.
import type { Listing, PlatformName } from "../../src/model.ts";

// A key pressed with the player focused, or an element clicked.
export type Control = { key: string } | { click: string };
// What starts a page that waits for its own play button: a selector, or an element and its text.
export type Play = string | { click: string; text: string | string[] };
export type Site = {
  origin: string;
  episode: {
    url: string;
    listing: Listing;
    length: number;
    seekTo: number;
    scene: { start: number; end: number };
    breaks?: number[];
    adAt?: number;
    play?: Play;
  };
  next: { listing: Listing };
  movie?: { url: string; listing: Listing; play?: Play };
  controls?: { back?: Control; forward?: Control; mute?: Control };
  close?: { click: string };
  resume?: string;
};

// Every site has test titles.
export type SiteName = PlatformName;

export const SITES: Record<SiteName, Site> = {
  netflix: {
    origin: "https://www.netflix.com",
    episode: {
      url: "https://www.netflix.com/watch/82132225",
      listing: {
        kind: "show",
        title: "STEEL BALL RUN JoJo’s Bizarre Adventure",
        season: 2,
        episode: 2,
        episodeTitle: "The Sheriff's Request to Mountain Tim",
      },
      length: 1516,
      seekTo: 250,
      scene: { start: 150, end: 165 },
      breaks: [380.3, 800.8],
    },
    controls: { back: { key: "ArrowLeft" }, forward: { key: "ArrowRight" }, mute: { key: "m" } },
    // What follows the test episode.
    next: {
      listing: {
        kind: "show",
        title: "STEEL BALL RUN JoJo’s Bizarre Adventure",
        season: 2,
        episode: 3,
        episodeTitle: "The Desert-Born Outlaws",
      },
    },
    movie: { url: "https://www.netflix.com/watch/81161626", listing: { kind: "movie", title: "Red Notice" } },
    // No `close` yet: its player's back button isn't confirmed live (opening /browse loads a new page,
    // which closes nothing).
  },
  primevideo: {
    origin: "https://www.primevideo.com",
    episode: {
      url: "https://www.primevideo.com/detail/0HH1IVDLWSB6Q95LAQTOXV3XVO?autoplay=1",
      listing: { kind: "show", title: "The Mentalist", season: 1, episode: 6, episodeTitle: "Red Handed" },
      length: 2630,
      seekTo: 1200,
      scene: { start: 1545, end: 1560 },
      // A seek this far plays any unplayed break before it first (not every session has one).
      adAt: 2380,
    },
    controls: { back: { key: "ArrowLeft" }, forward: { key: "ArrowRight" } },
    next: { listing: { kind: "show", title: "The Mentalist", season: 1, episode: 7, episodeTitle: "Seeing Red" } },
    movie: {
      url: "https://www.primevideo.com/detail/0JND4Z0CE8VO4ZU7DUZONIQF38?autoplay=1",
      listing: { kind: "movie", title: "In the Grey" },
    },
    close: { click: 'button[aria-label="Close player"]' },
  },
  hbomax: {
    origin: "https://www.hbomax.com",
    episode: {
      url: "https://www.hbomax.com/video/watch/bcb90a39-0242-4fc8-b252-55a44fe17f18",
      listing: { kind: "show", title: "The Sopranos", season: 1, episode: 2, episodeTitle: "46 Long" },
      length: 2982,
      seekTo: 600,
      scene: { start: 150, end: 165 },
      // The first moves between loads (live: 728.74 s or 740.74 s): its scenes and start allow for both.
      breaks: [740.74, 1416.38],
    },
    controls: {
      back: { click: '[data-testid="player-ux-skip-back-button"]' },
      forward: { click: '[data-testid="player-ux-skip-forward-button"]' },
      mute: { click: '[data-testid="player-ux-volume-button"]' },
    },
    next: { listing: { kind: "show", title: "The Sopranos", season: 1, episode: 3, episodeTitle: "Denial, Anger, Acceptance" } },
    movie: {
      url: "https://www.hbomax.com/video/watch/6402cd51-7006-4a4d-bb67-6bf3be5993bd",
      listing: { kind: "movie", title: "Goodfellas" },
    },
    close: { click: '[data-testid="player-ux-back-button"]' },
  },
  crunchyroll: {
    origin: "https://www.crunchyroll.com",
    episode: {
      url: "https://www.crunchyroll.com/watch/G0DUN34X7/that-day---the-fall-of-shiganshina-part-2",
      listing: {
        kind: "show",
        title: "Attack on Titan",
        season: 1,
        episode: 2,
        episodeTitle: "That Day - The Fall of Shiganshina, Part 2",
      },
      length: 1450,
      seekTo: 600,
      scene: { start: 150, end: 165 },
    },
    controls: {
      back: { click: '[data-testid="jump-backward-button"]' },
      forward: { click: '[data-testid="jump-forward-button"]' },
      mute: { click: '[data-testid="volume-slider-container"] svg' },
    },
    next: {
      listing: {
        kind: "show",
        title: "Attack on Titan",
        season: 1,
        episode: 3,
        episodeTitle: "A Dim Light Amid Despair - Humanity's Comeback, Part 1",
      },
    },
    movie: { url: "https://www.crunchyroll.com/watch/G50UZXXWP/suzume", listing: { kind: "movie", title: "Suzume" } },
    // The show's name under the player: the site leaves the player for the show's page.
    close: { click: '[data-t="show-title-link"]' },
  },
  paramountplus: {
    origin: "https://www.paramountplus.com",
    episode: {
      url: "https://www.paramountplus.com/shows/video/GiT2g10UkndlHlKNrpoKDhW2sqPjGcJm/",
      listing: { kind: "show", title: "Tulsa King", season: 1, episode: 2, episodeTitle: "Center of the Universe" },
      length: 2241,
      seekTo: 600,
      scene: { start: 150, end: 165 },
      breaks: [829.87, 1077.28],
    },
    controls: { back: { click: ".btn-rewind" }, forward: { click: ".btn-fast-forward" }, mute: { click: ".btn-volume" } },
    next: { listing: { kind: "show", title: "Tulsa King", season: 1, episode: 3, episodeTitle: "Caprice" } },
    // A paused video is covered by an ad, which a click on the video opens (live): its own way back plays it.
    resume: ".pause-panel-return-button",
    // A movie's address is its page, where it starts on Watch Now (live).
    movie: {
      url: "https://www.paramountplus.com/movies/video/ALVE01M1ZF14S7EACV603N676QYESZ/",
      play: ".watchMovieButton",
      listing: { kind: "movie", title: "Four Letters of Love" },
    },
    // No `close`: every way out of its player loads a new page (live), which closes nothing.
  },
  appletv: {
    origin: "https://tv.apple.com",
    episode: {
      // Its page plays it on its first capsule button (live: "Play", or its progress once started).
      url: "https://tv.apple.com/au/episode/lazarus-come-forth/umc.cmc.1satwmkrp3g3mrytncw1u9qay",
      play: '[data-testid="capsule-button"]',
      listing: { kind: "show", title: "Nocturne", season: 1, episode: 1, episodeTitle: "Lazarus, Come Forth!" },
      // The episode's own, without the stream's 36 s pre-roll and 104 s of promos (live).
      length: 3746.308,
      seekTo: 600,
      scene: { start: 150, end: 165 },
    },
    next: { listing: { kind: "show", title: "Nocturne", season: 1, episode: 2, episodeTitle: "For Such a Time as This" } },
    controls: {
      back: { click: '[data-testid="playback-controls-skip-back"]' },
      forward: { click: '[data-testid="playback-controls-skip-forward"]' },
      mute: { click: ".volume-unified__indicator" },
    },
    close: { click: '[data-testid="close-button"]' },
    // A movie's address is its page, which plays it on its first capsule button, "Play" (live).
    movie: {
      url: "https://tv.apple.com/au/movie/wolfs/umc.cmc.c3xhu25rw4jxxxzq4oio6snu",
      play: '[data-testid="capsule-button"]',
      listing: { kind: "movie", title: "Wolfs" },
    },
  },
  disneyplus: {
    origin: "https://www.disneyplus.com",
    episode: {
      // Its address plays it, from where the account left off (live).
      url: "https://www.disneyplus.com/en-gb/play/017aa9c6-74ce-4639-950d-b0cb0d7f5ee4",
      listing: { kind: "show", title: "Loki", season: 1, episode: 2, episodeTitle: "The Variant" },
      length: 3318.292,
      seekTo: 600,
      scene: { start: 150, end: 165 },
      // Its mid-rolls, in the content's time, the same on every load (live); a 45 s pre-roll plays first.
      breaks: [737.667, 1493.083, 2268.292],
    },
    next: { listing: { kind: "show", title: "Loki", season: 1, episode: 3, episodeTitle: "Lamentis" } },
    // Its keys, with the player focused (live: 10 s each way, M toggles the sound).
    controls: { back: { key: "ArrowLeft" }, forward: { key: "ArrowRight" }, mute: { key: "m" } },
    movie: {
      url: "https://www.disneyplus.com/en-gb/play/8766334b-2f52-44c4-aa6c-89879be1fe8b",
      listing: { kind: "movie", title: "Kingdom of Heaven" },
    },
    // The title bug's back arrow, in its shadow root (found there by clickSelector).
    close: { click: '[data-qa~="title-bug.backArrow"]' },
  },
};
