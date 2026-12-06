// What the live tests act through (tests.ts): the site's tab, PureStream's background, the probe in dev
// builds (src/dev/probe.ts), and the scenes served in place of the API. PureStream is read only through the probe.
import type { PlatformProbe } from "../../src/dev/probe.ts";
import type { SeveritySetting } from "../../src/config.ts";
import type { Listing, Severity } from "../../src/model.ts";
import { call, evaluate, extensionSession, sleep, type Cdp, type Json, type tabHandle } from "./cdp.ts";
import { SITES, type Control, type Play, type SiteName } from "./sites.ts";

// Only inside functions run in PureStream's background.
declare const chrome: Json;

export type Probe = PlatformProbe;
export type Tab = ReturnType<typeof tabHandle>;
export type Span = { start: number; end: number };

export { sleep };

export const PLAYER_LOADS_MS = 40_000;
const CONTENT_PLAYS_MS = 180_000; // past a pre-roll
const SHOWN_MS = 1_500; // the overlay after a fake hover
// As long as PureStream waits for what's playing before warning the viewer (listing-rules.ts).
export const READ_MS = 15_000;
const POLL_MS = 250;

// Outcomes: passed; failed; doesn't apply to the site (why); untested: it couldn't be carried out this run
// (the site didn't load, no ad came), so it's neither a pass nor a failure.
export type Outcome = { result: "pass" | "fail" | "untested" | "skip"; detail: string };
export const pass = (detail = ""): Outcome => ({ result: "pass", detail });
export const fail = (detail: string): Outcome => ({ result: "fail", detail });
export const untested = (detail: string): Outcome => ({ result: "untested", detail });

export const near = (a: number | null | undefined, b: number | null | undefined, within: number) =>
  typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= within;
export const seconds = (t: unknown) => (typeof t === "number" ? t.toFixed(1) : String(t));
// A listing as PureStream's session status shows it.
export const shown = (l: Listing) => (l.kind === "show" ? `${l.title} · S${l.season} E${l.episode}` : l.title);
// The content time, NaN while unknown, so a comparison with it is false.
export const timeOf = (p: Probe | null) => p?.contentTime ?? Number.NaN;
// Why a read failed, if it did.
export const errorOf = (read: { ok: true } | { ok: false; error: string } | null | undefined) =>
  read && !read.ok ? read.error : undefined;
// The title the session shows, if it shows one.
export const titleOf = (p: Probe | null) => (p && "title" in p.session ? p.session.title : undefined);
// What the read listing gets wrong, field by field: none when it's right.
export const listingDifferences = (read: Listing, expected: Listing) =>
  Object.entries(expected)
    .filter(([key, value]) => (read as Record<string, unknown>)[key] !== value)
    .map(([key, value]) => `${key}: read ${JSON.stringify((read as Record<string, unknown>)[key])}, expected ${JSON.stringify(value)}`);
// `check`'s first truthy answer within `ms`, or null.
const poll = async <T>(check: () => T | Promise<T>, ms: number): Promise<T | null> => {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(POLL_MS)) {
    const answer = await check();
    if (answer) return answer;
  }
  return null;
};

// PureStream's settings with the defaults, one severity's changed.
const DEFAULTS = {
  enabled: true,
  promptsEnabled: true,
  skipPromptsEnabled: true,
  communityReportsEnabled: true,
  severities: { 1: { action: "Skip", mute: false }, 2: { action: "Skip", mute: false }, 3: { action: "Skip", mute: false } },
};

// Two scenes either side of a break the site plays at `at`, for the tests around ads.
export const aroundBreak = (at: number) => ({
  before: { start: at - 30, end: at - 15, severity: 1 },
  after: { start: at + 2, end: at + 17, severity: 2 },
});

// What PureStream asks for the test episode's scenes (listingParams, src/api/listings.ts), and what each site asked.
const episodeQuery = (name: SiteName) => {
  const listing = SITES[name].episode.listing;
  const query = new URLSearchParams({ platform: name, title: listing.title });
  if (listing.kind === "show") {
    query.set("season", String(listing.season));
    query.set("episode", String(listing.episode));
    if (listing.episodeTitle) query.set("episode_title", listing.episodeTitle);
  }
  return { path: `/listings/${listing.kind}/segments`, query };
};
const sameQuery = (a: URLSearchParams, b: URLSearchParams) =>
  [...a].length === [...b].length && [...a].every(([key, value]) => b.get(key) === value);
export const sceneRequests: Partial<Record<SiteName, { served: boolean; last: string }>> = {};
const isSite = (name: string | null): name is SiteName => !!name && name in SITES;

// The test episode gets its scenes, as other people's; anything else (the movie, the next episode) none.
export const scenesFor = (url: URL) => {
  const name = url.searchParams.get("platform");
  if (!isSite(name)) return [];
  const { path, query } = episodeQuery(name);
  const served = url.pathname.endsWith(path) && sameQuery(url.searchParams, query);
  sceneRequests[name] = { served: served || !!sceneRequests[name]?.served, last: `${url.pathname}${url.search}` };
  if (!served) return [];
  const { scene, breaks } = SITES[name].episode;
  const around = breaks?.[0] === undefined ? null : aroundBreak(breaks[0]);
  return [{ ...scene, severity: 3 }, ...(around ? [around.before, around.after] : [])];
};

// One session on PureStream's background for the whole run, attached again if the worker restarted.
export const backgroundOf = (cdp: Cdp) => {
  let attached: Awaited<ReturnType<typeof extensionSession>> | null = null;
  const run = async <A extends Json[]>(fn: (...args: A) => unknown, ...args: A): Promise<Json> => {
    const session = (attached ??= await extensionSession(cdp));
    return evaluate(cdp, session.sessionId, call(fn, ...args)).catch(async (error) => {
      await session.done().catch(() => {});
      attached = null;
      throw error;
    });
  };
  return { run, close: async () => attached?.done().catch(() => {}) };
};

// Page code (run with `tab.inPage`): the largest video, as players have one.
type VideoState = { time: number; paused: boolean; seeking: boolean; muted: boolean; filter: string };
const videoState = (): VideoState | undefined => {
  const [v] = [...document.querySelectorAll("video")].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
  return v && { time: v.currentTime, paused: v.paused, seeking: v.seeking, muted: v.muted || v.volume === 0, filter: v.style.filter };
};

export type Background = ReturnType<typeof backgroundOf>;
type ProbeMessage = { type: "PLATFORM_PROBE" } | { type: "PLATFORM_HOVER" } | { type: "PLATFORM_SEEK"; time: number };

// One site's handle on its tab: navigate, read the page, probe and seek through the adapter, and use the
// site's controls.
export const siteHandle = (background: Background, tab: Tab, name: SiteName) => {
  const site = SITES[name];
  // The runner's tab is the active one on the site.
  const message = (msg: ProbeMessage): Promise<Json> =>
    background
      .run(
        (origin: string, msg: ProbeMessage) =>
          chrome.tabs.query({ active: true }).then((tabs: { id: number; url?: string }[]) => {
            const found = tabs.find((t) => t.url?.startsWith(origin));
            return found ? chrome.tabs.sendMessage(found.id, msg).catch(() => null) : null;
          }),
        site.origin,
        msg,
      )
      .catch(() => null);
  const t = {
    name,
    site,
    tab,
    probed: null as Probe | null,
    // What PureStream sees now, or null when it doesn't answer: never the last answer in its place (`probed` keeps it,
    // for the report).
    probe: async (): Promise<Probe | null> => {
      const p: Probe | null = await message({ type: "PLATFORM_PROBE" });
      if (p) t.probed = p;
      return p;
    },
    hover: () => message({ type: "PLATFORM_HOVER" }),
    // True once sent: PureStream seeks only while it knows the content time.
    seek: (time: number): Promise<boolean> => message({ type: "PLATFORM_SEEK", time }),
    waitFor: async (check: (p: Probe) => unknown, ms: number): Promise<Probe | null> => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const p: Probe | null = await message({ type: "PLATFORM_PROBE" });
        if (p) t.probed = p;
        if (p && check(p)) return p;
        await sleep(POLL_MS);
      }
      return null;
    },
    goto: async (url: string) => {
      await tab.navigate(url);
      await sleep(4_000);
    },
    // A page that waits for its own play button (`play` in sites.ts: a selector, or an element and its text).
    start: (play: Play) =>
      typeof play === "string"
        ? tab.clickSelector(play, { reveal: true })
        : tab.clickSelector(play.click, { reveal: true, text: play.text }),
    // The test episode playing, past any ad: opened again if the tab is elsewhere. With `read`, PureStream
    // has also read it as the episode.
    onEpisode: async ({ read = true } = {}): Promise<Probe | null> => {
      const expected = shown(site.episode.listing);
      const here = await t.probe();
      if (!here?.video || (titleOf(here) && titleOf(here) !== expected)) {
        await t.goto(site.episode.url);
        if (site.episode.play) await t.start(site.episode.play);
      }
      // Chrome lets a site start playing on its own only once it's been used a while (live: HBO Max waited
      // paused): still paused 5 s after its video appeared, it's played as a viewer would.
      if ((await t.waitFor((p) => p.video, PLAYER_LOADS_MS)) && !(await t.waitFor((p) => !p.video?.paused, 5_000))) await t.play();
      return t.waitFor((p) => p.video && !p.video.paused && !p.adPlaying && (!read || titleOf(p) === expected), CONTENT_PLAYS_MS);
    },
    // A click on the video plays it on most players; one that only takes focus from it plays on Space (live:
    // HBO Max). A site that covers a paused video names its own control instead (`resume`).
    play: async (): Promise<void> => {
      if (site.resume) {
        if (!(await tab.clickSelector(site.resume))) await tab.key("Space");
        return;
      }
      const [x, y] = await tab.videoMiddle();
      await tab.click(x, y);
      if (!(await t.waitFor((p) => !p.video?.paused, 1_500))) await tab.key("Space");
    },
    // A click on the video, which pauses most players; Space where it only takes focus (HBO Max).
    pause: async (): Promise<boolean> => {
      const [x, y] = await tab.videoMiddle();
      await tab.click(x, y);
      if (!(await t.waitFor((p) => p.video?.paused, 1_500))) await tab.key("Space");
      return !!(await t.waitFor((p) => p.video?.paused, 1_500));
    },
    // The player focused for its keys, playing: a click on it, then played again if it paused.
    focusPlayer: async (): Promise<void> => {
      if ((await t.probe())?.video?.paused) await t.play();
      await t.pause();
      await t.play();
    },
    // One of the site's own controls (`controls` in sites.ts), ready to press: null when it has none. A key
    // is pressed with the player focused, which happens now, so the press itself is quick.
    control: async (which: "back" | "forward" | "mute"): Promise<(() => Promise<boolean>) | null> => {
      const control: Control | undefined = site.controls?.[which];
      if (!control) return null;
      if ("click" in control) return () => tab.clickSelector(control.click, { reveal: true });
      await t.focusPlayer();
      return async () => (await tab.key(control.key), true);
    },
    // Whether the page draws frames now.
    drawing: (): Promise<boolean> =>
      tab
        .inPage(() => new Promise((resolve) => (requestAnimationFrame(() => resolve(true)), setTimeout(() => resolve(false), 1000))))
        .catch(() => true),
    video: (): Promise<VideoState | null> => tab.inPage(videoState).catch(() => null),
    // Whether the page's own video plays (an ad counts), not PureStream's view of it: "missing" or "still"
    // when it doesn't, which is the test episode gone (off the site, a free premiere ended, signed out).
    pagePlays: async (): Promise<"missing" | "still" | "playing"> => {
      if (!(await poll(t.video, PLAYER_LOADS_MS))) return "missing";
      await sleep(5_000);
      if ((await t.video())?.paused) await t.play();
      const from = (await t.video())?.time;
      return (await poll(async () => (await t.video())?.time !== from, 10_000)) ? "playing" : "still";
    },
    // The video every ~16 ms for `ms` (timers, not frames: a covered window draws none).
    sampleVideo: (ms: number): Promise<{ time: number; seeking: boolean; filter: string }[]> =>
      tab.inPage(
        (ms: number) =>
          new Promise((resolve) => {
            const samples: { time: number; seeking: boolean; filter: string }[] = [];
            const timer = setInterval(() => {
              const [v] = [...document.querySelectorAll("video")].sort(
                (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
              );
              if (v) samples.push({ time: v.currentTime, seeking: v.seeking, filter: v.style.filter });
            }, 16);
            setTimeout(() => (clearInterval(timer), resolve(samples)), ms);
          }),
        ms,
      ),
    // PureStream's settings: the defaults, or with one severity's action and mute changed.
    settings: (severity?: Severity, setting?: SeveritySetting) =>
      background.run(
        (config: object | null) => (config ? chrome.storage.sync.set({ config }) : chrome.storage.sync.remove("config")),
        severity && setting ? { ...DEFAULTS, severities: { ...DEFAULTS.severities, [severity]: setting } } : null,
      ),
  };
  return t;
};
export type SiteHandle = ReturnType<typeof siteHandle>;

// Tries for `ms`, bringing the overlay up first where the site unmounts it (Prime Video), as PureStream does.
export const whileShown = async (t: SiteHandle, check: (p: Probe) => unknown, ms = 5 * SHOWN_MS) => {
  for (const until = Date.now() + ms; Date.now() < until;) {
    if (t.probed?.forceHover) await t.hover();
    const p = await t.waitFor(check, SHOWN_MS);
    if (p) return p;
  }
  return null;
};

// How far a time moves in 3 s of playing, measured again (up to 3 times) when a jump lands in the window: a
// scene skipped, a seek the site finishes after a break.
export const movesIn3s = async (t: SiteHandle) => {
  let moved: number | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    const first = await t.probe();
    await sleep(3000);
    const second = await t.probe();
    moved = second?.contentTime == null || first?.contentTime == null ? undefined : second.contentTime - first.contentTime;
    if (near(moved, 3, 0.7)) break;
  }
  return moved;
};

// The test episode playing with its content time known (past a pre-roll that isn't an ad, which has none: Apple
// TV's), for the tests that seek in it. The clock test is the one that fails when the time never comes.
export const timed = async (t: SiteHandle) =>
  !!(await t.onEpisode()) && !!(await t.waitFor((p) => p.contentTime !== null, CONTENT_PLAYS_MS));

// The content times seen every 100 ms through `start`–`end`: from the first before `start` (a seek has
// landed, not the time from before it), or with `playing` from the first, to the first past `end`, for `ms`
// at most. Empty when it never landed.
export const timesThrough = async (t: SiteHandle, { start, end }: Span, ms: number, { playing = false } = {}) => {
  const seen: number[] = [];
  for (const until = Date.now() + ms; Date.now() < until && !seen.some((s) => s >= end); await sleep(100)) {
    const p = await t.probe();
    if (typeof p?.contentTime === "number" && (playing || seen.length || p.contentTime < start)) seen.push(p.contentTime);
  }
  return seen;
};
// Where a skip through `scene` began: the last time seen before the first at or past its end.
export const jumpedFrom = (seen: number[], { end }: Span) => {
  const landed = seen.findIndex((s) => s >= end);
  return landed > 0 ? seen[landed - 1] : undefined;
};
// Times well inside a scene (half a second in from either end, for the clock's steps).
export const inside = (times: number[], { start, end }: Span) => times.filter((s) => s > start + 0.5 && s < end - 0.5);
