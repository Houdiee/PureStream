// The live tests, in the order they run, each written once for every site (run.ts runs them, harness.ts is
// what they act through). Only what the site decides: its markup, and its player's seeks, time, ads and keys.
// What PureStream does the same everywhere is tested on a simulated page (tests/page/). `extensive`: only with
// --extensive. `needs`: the health checks it can't run without (by default the video, what's playing and the clock).
import {
  PLAYER_LOADS_MS,
  READ_MS,
  aroundBreak,
  fail,
  errorOf,
  inside,
  jumpedFrom,
  movesIn3s,
  near,
  pass,
  listingDifferences,
  sceneRequests,
  seconds,
  shown,
  sleep,
  timed,
  timeOf,
  timesThrough,
  titleOf,
  untested,
  whileShown,
  type Outcome,
  type Probe,
  type SiteHandle,
} from "./harness.ts";

export type LiveTest = {
  id: string;
  name: string;
  extensive?: boolean;
  // The health checks it can't run without (by default the video, what's playing and the clock).
  needs?: string[];
  // Why it doesn't apply to the site, or nothing.
  applies?: (p: Probe) => string | null;
  run: (t: SiteHandle) => Promise<Outcome>;
};

// Filtering turned off for a reason the site allows: an ad where there's no clock to read after it, or a
// stream longer than the content where ads can't be seen.
const OFF_ALLOWED = ["ads", "adsUnseen"];
const adsApply = (p: Probe) =>
  p.ads === "none" ? "no ads" : p.ads === "undetected" ? "ads unseen" : p.clock === "none" ? "no clock" : null;
const list = (times: (number | undefined)[]) => times.map(seconds).join(", ");

export const ALL_TESTS: LiveTest[] = [
  {
    id: "video",
    name: "Video found",
    // On the test episode the run opened.
    run: async (t) => {
      const p = await t.waitFor((p) => p.video && p.session.kind !== "noVideo", PLAYER_LOADS_MS);
      // No video on the page at all is the site not loading; one the adapter misses is the adapter.
      if (!p && !(await t.tab.inPage(() => document.querySelectorAll("video").length)))
        return untested("the site loaded no player: the connection?");
      if (!p?.video) return fail(`the page has a video the adapter doesn't find (${t.probed?.videoError})`);
      const { width, height } = p.video;
      if (width < 400) return fail(`a ${width}x${height} video, not the player's`);
      return pass(`${width}x${height}`);
    },
  },
  {
    id: "noAd",
    name: "No ad sign during the episode",
    applies: (p) => (p.ads === "none" ? "no ads" : p.ads === "undetected" ? "ads unseen" : null),
    run: async (t) => {
      // A sign that matched all the time would pause filtering for good: a real ad ends.
      if (await t.onEpisode({ read: false })) return pass();
      return t.probed?.adPlaying ? fail("an ad was seen the whole time") : untested("the episode didn't play");
    },
  },
  {
    id: "listing",
    name: "What's playing (episode)",
    run: async (t) => {
      if (!(await t.onEpisode({ read: false }))) return untested("the episode didn't play");
      const p = await whileShown(t, (p) => p.listing.ok, READ_MS);
      if (!p?.listing.ok) return fail(`nothing read (${errorOf(t.probed?.listing)})`);
      const wrong = listingDifferences(p.listing.value, t.site.episode.listing);
      return wrong.length ? fail(wrong.join("; ")) : pass(shown(p.listing.value));
    },
  },
  {
    id: "clock",
    name: "Content clock and length",
    run: async (t) => {
      if (!(await t.onEpisode())) return untested("the episode didn't play");
      const p = await t.waitFor((p) => p.contentTime !== null || p.session.kind === "off", 5_000);
      const off = t.probed?.session.kind === "off" && t.probed.session.reason;
      if (off)
        return OFF_ALLOWED.includes(off) ? untested(`filtering is off for this video (${off})`) : fail(`filtering turned off (${off})`);
      if (!p) return fail("no content time");
      const { length } = t.site.episode;
      if (!near(p.contentLength, length, 3)) return fail(`length ${seconds(p.contentLength)} s, expected ${length} s`);
      // The player's own time (or the video's, with no clock): it moves with playback.
      if (p.clock !== "onScreen") {
        const moved = await movesIn3s(t);
        return near(moved, 3, 0.7) ? pass(`moved ${seconds(moved)} s in 3 s`) : fail(`moved ${seconds(moved)} s in 3 s`);
      }
      const read = await whileShown(t, (p) => p.shownClock?.ok);
      if (!read?.shownClock?.ok) return fail(`the clock never showed (${errorOf(t.probed?.shownClock)})`);
      // The display shows whole seconds, rounded, and redraws a moment late.
      const says = `shows ${seconds(read.shownClock.value)} s at ${seconds(read.contentTime)} s`;
      return near(read.shownClock.value, read.contentTime, 1.3) ? pass(says) : fail(says);
    },
  },
  {
    id: "seek",
    name: "Seek",
    extensive: true,
    run: async (t) => {
      if (!(await timed(t))) return untested("the episode didn't play");
      // Forward, then back, as PureStream seeks: a skip, then a rewind into a skipped scene or "Watch it"
      // (live: Crunchyroll's player never loaded a jump back set on the video).
      const landed: string[] = [];
      for (const target of [t.site.episode.seekTo, Math.round(t.site.episode.seekTo / 2)]) {
        const asked = Date.now();
        if (!(await t.seek(target))) return untested("the time was unknown at the seek");
        const p = await t.waitFor((p) => p.adPlaying || near(p.contentTime, target + (Date.now() - asked) / 1000, 1.5), 12_000);
        if (!p) return fail(`not at ${target} s in 12 s (at ${seconds(t.probed?.contentTime)} s)`);
        if (p.adPlaying) return untested("an ad played first");
        landed.push(seconds(p.contentTime));
      }
      return pass(`landed at ${landed.join(" s, then back at ")} s`);
    },
  },
  {
    id: "skip",
    name: "A scene skipped",
    extensive: true,
    run: async (t) => {
      const { start, end } = t.site.episode.scene;
      if (!(await timed(t))) return untested("the episode didn't play");
      // Served only for the exact request the test episode should make.
      const { served, last } = sceneRequests[t.name] ?? {};
      if (!served)
        return fail(`PureStream never asked for the test episode's scenes (${last ? `it asked for ${last}` : "nor anything else"})`);
      if (!(await t.seek(start - 4))) return untested("the time was unknown at the seek");
      // Every time seen, every 100 ms: the skip mustn't show any inside the scene.
      const seen = await timesThrough(t, { start, end }, 15_000);
      if (t.probed?.adPlaying) return untested("an ad played");
      if (!seen.length) return untested(`the seek didn't land before the scene (at ${seconds(t.probed?.contentTime)} s)`);
      if (inside(seen, { start, end }).length) return fail(`played inside the scene at ${list(inside(seen, { start, end }))} s`);
      if (!seen.some((s) => s >= end)) return fail(`never got past the scene (last ${seconds(seen.at(-1))} s)`);
      // From the scene's start, to the second.
      const from = jumpedFrom(seen, { start, end });
      if (!near(from, start, 1)) return fail(`skipped from ${seconds(from)} s, not ${start} s`);
      return pass(`${start} → ${end} s, from ${seconds(from)} s`);
    },
  },
  {
    id: "mute",
    name: "Muted through the scene only",
    extensive: true,
    run: async (t) => {
      const { start, end } = t.site.episode.scene;
      if (!(await timed(t))) return untested("the episode didn't play");
      const mute = await t.control("mute");
      if (!mute) return untested("no mute control in sites.ts");
      try {
        // A video opened by address may start muted (Chrome's autoplay rule): the viewer unmutes it.
        if ((await t.video())?.muted) await mute();
        await sleep(500);
        if ((await t.video())?.muted) return untested("the video stayed muted");
        await t.settings(3, { action: "Nothing", mute: true });
        if (!(await t.seek(start - 3))) return untested("the time was unknown at the seek");
        await t.waitFor((p) => timeOf(p) < start, 10_000);
        const before = (await t.video())?.muted;
        await t.waitFor((p) => timeOf(p) > start + 1 && timeOf(p) < end - 2, 10_000);
        const during = (await t.video())?.muted;
        await t.waitFor((p) => timeOf(p) > end + 0.5, 20_000);
        await sleep(300);
        const after = (await t.video())?.muted;
        if (before || !during || after) return fail(`muted ${before}, ${during}, ${after} before, during and after the scene`);
        // The viewer's own mute, before the scene: still muted after it.
        if (!(await t.seek(start - 6))) return untested("the time was unknown at the seek");
        await t.waitFor((p) => timeOf(p) < start, 10_000);
        await mute();
        await sleep(500);
        if (!(await t.video())?.muted) return untested("the site's mute didn't mute");
        await t.waitFor((p) => timeOf(p) > end + 0.5, 25_000);
        await sleep(300);
        const kept = (await t.video())?.muted;
        await mute();
        return kept ? pass("muted through the scene only; the viewer's own mute kept") : fail("PureStream unmuted what the viewer muted");
      } finally {
        await t.settings();
      }
    },
  },
  {
    id: "rewind",
    name: "Rewind into a skipped scene",
    extensive: true,
    run: async (t) => {
      const scene = t.site.episode.scene;
      if (!(await timed(t))) return untested("the episode didn't play");
      if (!(await t.seek(scene.start - 3))) return untested("the time was unknown at the seek");
      // Landed before the scene, then skipped past it.
      if (!(await t.waitFor((p) => timeOf(p) < scene.start, 10_000)))
        return untested(`the seek didn't land before the scene (at ${seconds(t.probed?.contentTime)} s)`);
      if (!(await t.waitFor((p) => timeOf(p) > scene.end + 1, 15_000)))
        return untested(`didn't play on past the scene (at ${seconds(t.probed?.contentTime)} s)`);
      const back = await t.control("back");
      if (!back) return untested("no back control in sites.ts");
      // The video's own time less the content's, to place each sample.
      const [p, video] = await Promise.all([t.probe(), t.video()]);
      if (!video || Number.isNaN(timeOf(p))) return untested("the time was unknown before the site's back");
      if (timeOf(p) > scene.end + 9) return untested("too far past the scene for the site's back (10 s) to reach it");
      const offset = video.time - timeOf(p);
      const sampling = t.sampleVideo(2_500);
      if (!(await back())) return untested("the site's back control isn't on the page");
      const samples = await sampling;
      // Where the back went, seeking or not, before PureStream sent it on.
      const went = Math.min(...samples.map((s) => s.time - offset));
      if (!(went < scene.end - 0.5)) return untested(`the site's back went to ${seconds(went)} s, not into the scene`);
      // A frame drawn inside it: not seeking, not blacked out.
      const showed = samples.filter((s) => !s.seeking && s.filter !== "brightness(0)").map((s) => s.time - offset);
      if (inside(showed, scene).length) return fail(`showed the scene at ${list(inside(showed, scene))} s`);
      // Skipped again when reached.
      const seen = await timesThrough(t, scene, 20_000);
      if (inside(seen, scene).length) return fail(`played inside the scene at ${list(inside(seen, scene))} s`);
      return pass("straight to before the scene, no frame of it, skipped again");
    },
  },
  {
    id: "keys",
    name: "The scene manager's keys",
    extensive: true,
    run: async (t) => {
      const { start } = t.site.episode.scene;
      if (!(await timed(t))) return untested("the episode didn't play");
      const managerOpens = () => t.waitFor((p) => p.overlay.panel === "sceneManager", 2_000);
      const closed = async () => (await sleep(800), (await t.probe())?.overlay.panel === null);
      // Alt+M opens and closes it.
      await t.tab.key("Alt+M");
      const opened = await managerOpens();
      await t.tab.key("Alt+M");
      if (!opened) return fail("Alt+M opened no scene manager");
      if (!(await closed())) return fail("Alt+M didn't close it");
      // Windowed: with a toast up, both on top.
      try {
        await t.settings(3, { action: "Blur", mute: false });
        if (!(await t.seek(start - 1))) return untested("the time was unknown at the seek");
        if (!(await t.waitFor((p) => p.overlay.toasts > 0 && timeOf(p) > start, 8_000))) return untested("no toast came");
        await t.tab.key("Alt+M");
        await managerOpens();
        await sleep(500);
        const overlay = (await t.probe())?.overlay;
        await t.tab.key("Alt+M");
        if (!overlay || overlay.panel !== "sceneManager" || !overlay.toasts)
          return untested("the toast left before the scene manager opened");
        if (!overlay.onTop) return fail("the scene manager or the toast isn't on top");
      } finally {
        await t.settings();
      }
      // with the player focused, Esc closes it and leaves the player.
      await t.focusPlayer();
      await t.tab.key("Alt+M");
      if (!(await managerOpens())) return fail("Alt+M opened nothing once the player had focus");
      await t.tab.key("Escape");
      if (!(await closed())) return fail("Esc didn't close the scene manager");
      const p = await t.probe();
      if (!p?.video || p.session.kind !== "active") return fail("Esc closed the player");
      return pass("Alt+M opens and closes it; both it and a toast on top; Esc closes it, not the player");
    },
  },
  {
    id: "report",
    name: "Alt+R after the site's own seek",
    extensive: true,
    run: async (t) => {
      // Played first: the control focuses the player for its keys, and a page opened after would take that focus.
      if (!(await timed(t))) return untested("the episode didn't play");
      const forward = await t.control("forward");
      if (!forward) return untested("no forward control in sites.ts");
      // Start is the content time at the press, within `within` s.
      const startAtPress = async (when: string, within: number) => {
        await t.tab.key("Alt+R");
        const p = await t.waitFor((p) => p.overlay.reportStart !== null && p.contentTime !== null, 3_000);
        if (!p) return `${when}: no report panel`;
        const { reportStart } = p.overlay;
        return near(reportStart, p.contentTime, within) ? null : `${when}: Start ${seconds(reportStart)} s at ${seconds(p.contentTime)} s`;
      };
      try {
        // Playing, right after the site's seek.
        if (!(await forward())) return untested("the site's forward control isn't on the page");
        const playing = await startAtPress("playing", 1.5);
        await t.tab.key("Escape");
        await sleep(500);
        // Paused, after the site's seek.
        if (!(await t.pause())) return untested(`couldn't pause the video (${playing ?? "the playing half passed"})`);
        await forward();
        await sleep(1_500);
        const paused = await startAtPress("paused", 1);
        const wrong = [playing, paused].filter(Boolean);
        return wrong.length ? fail(wrong.join("; ")) : pass("Start at the press, playing and paused");
      } finally {
        await t.tab.key("Escape");
        await t.play();
      }
    },
  },
  {
    id: "ads",
    name: "An ad, and the time after",
    extensive: true,
    applies: adsApply,
    run: async (t) => {
      const at = t.site.episode.breaks?.[0];
      if (!(await timed(t))) return untested("the episode didn't play");
      // Played into where the site puts a break, past the scene before it; elsewhere a seek to where it plays one.
      const into = at === undefined ? t.site.episode.adAt : at - 14;
      if (into === undefined) return untested("no fixed breaks nor adAt for this site in sites.ts");
      if (!(await t.seek(into))) return untested("the time was unknown at the seek");
      if (!(await t.waitFor((p) => p.adPlaying, 30_000))) return untested("no ad came (played already in this load?)");
      // PureStream sees the ad on its next frame.
      if (!(await t.waitFor((p) => p.contentTime === null, 1_000)))
        return fail(`the time stayed known during the ad (${seconds(t.probed?.contentTime)} s)`);
      // Alt+R does nothing during an ad.
      await t.tab.key("Alt+R");
      await sleep(800);
      if ((await t.probe())?.overlay.panel === "reportPanel") return fail("Alt+R opened the report panel during the ad");
      if (!(await t.waitFor((p) => !p.adPlaying, 240_000))) return untested("the ad didn't end in 4 min");
      const known = await t.waitFor((p) => p.contentTime !== null, 3_000);
      if (!known) return fail("the time wasn't known again within 3 s of the ad");
      if (at === undefined) {
        // A site may finish the seek its break interrupted (live: Netflix, HBO Max): measured again then.
        const moved = await movesIn3s(t);
        return near(moved, 3, 0.7)
          ? pass(`known again at ${seconds(known.contentTime)} s`)
          : fail(`moved ${seconds(moved)} s in 3 s after the ad`);
      }
      // the scene just after the break, skipped from its start.
      const { after } = aroundBreak(at);
      // Played on from the ad, no seek: every time counts.
      const seen = await timesThrough(t, after, 40_000, { playing: true });
      if (inside(seen, after).length) return fail(`played inside the scene after the break at ${list(inside(seen, after))} s`);
      if (!seen.some((s) => s >= after.end)) return fail(`never got past the scene after the break (last ${seconds(seen.at(-1))} s)`);
      const from = jumpedFrom(seen, after);
      if (!near(from, after.start, 1)) return fail(`the scene after the break skipped from ${seconds(from)} s, not ${after.start} s`);
      return pass(`known again at ${seconds(known.contentTime)} s; the scene after it skipped from its start`);
    },
  },
  {
    id: "overBreak",
    name: "Back over a played break",
    extensive: true,
    applies: adsApply,
    run: async (t) => {
      const at = t.site.episode.breaks?.[0];
      if (at === undefined) return untested("no fixed breaks for this site in sites.ts");
      if (!(await timed(t))) return untested("the episode didn't play");
      const { before, after } = aroundBreak(at);
      if (!(await t.seek(before.start - 5))) return untested("the time was unknown at the seek");
      const seen = await timesThrough(t, { start: before.start, end: after.end }, 150_000);
      const shownInside = [...inside(seen, before), ...inside(seen, after)];
      if (shownInside.length) return fail(`played inside a scene at ${list(shownInside)} s`);
      if (!seen.some((s) => s >= after.end)) return untested(`never got past the break's scenes (last ${seconds(seen.at(-1))} s)`);
      const froms = [jumpedFrom(seen, before), jumpedFrom(seen, after)];
      if (!near(froms[0], before.start, 1) || !near(froms[1], after.start, 1))
        return fail(`skipped from ${list(froms)} s, not from the scenes' starts (${before.start}, ${after.start} s)`);
      return pass("both scenes skipped from their starts");
    },
  },
  {
    id: "next",
    name: "Next episode",
    extensive: true,
    run: async (t) => {
      if (!(await timed(t))) return untested("the episode didn't play");
      const previous = shown(t.site.episode.listing);
      const next = shown(t.site.next.listing);
      const target = t.site.episode.length - 12;
      if (!(await t.seek(target))) return untested("the time was unknown at the seek");
      // Mapped with the ads seen so far, a seek past breaks not played yet falls short: the time read there tells.
      const landed = await t.waitFor((p) => p.contentTime !== null, 10_000);
      if (timeOf(landed) < target - 30) await t.seek(target);
      // The site moves on by itself. From when the page shows the next episode, PureStream looks for a new
      // video once a second, so the previous episode's session may last that long on it, never longer.
      let nextShown: number | null = null;
      for (const until = Date.now() + 150_000; Date.now() < until; await sleep(200)) {
        const p = await t.probe();
        if (p?.listing.ok && shown(p.listing.value) === next) nextShown ??= Date.now();
        const lasted = nextShown === null ? null : Date.now() - nextShown;
        const title = titleOf(p);
        if (title === next) return pass(`${next}${lasted === null ? "" : `, ${lasted} ms after the page showed it`}`);
        if (title === previous && lasted !== null && lasted > 1500)
          return fail(`the previous episode's session lasted ${lasted} ms on the next one`);
        if (title && title !== previous) return fail(`the new video read as ${title}`);
      }
      return untested("the next episode didn't start within 2.5 min");
    },
  },
  {
    id: "movie",
    name: "What's playing (movie)",
    run: async (t) => {
      const { movie } = t.site;
      if (!movie) return untested("no movie this account can play, in sites.ts");
      const { url, play } = movie;
      await t.goto(url);
      if (play && !(await t.start(play))) return fail(`no ${JSON.stringify(play)} on the page`);
      if (!(await t.waitFor((p) => p.video, PLAYER_LOADS_MS))) return untested("the movie didn't load");
      const p = await whileShown(t, (p) => p.listing.ok, READ_MS);
      if (!p?.listing.ok) return fail(`nothing read (${errorOf(t.probed?.listing)})`);
      const wrong = listingDifferences(p.listing.value, movie.listing);
      return wrong.length ? fail(wrong.join("; ")) : pass(p.listing.value.title);
    },
  },
  {
    id: "closed",
    // Any player will do.
    needs: ["video"],
    name: "Player closed",
    extensive: true,
    run: async (t) => {
      const { close } = t.site;
      if (!close) return untested("no way to close this site's player in the page");
      if (!(await t.probe())?.video && !(await t.onEpisode({ read: false }))) return untested("no player open");
      if (!(await t.tab.clickSelector(close.click, { reveal: true }))) return fail(`no ${close.click} on the page`);
      const p = await t.waitFor((p) => !p.video && p.session.kind === "noVideo", 8_000);
      return p ? pass() : fail("the session kept a video");
    },
  },
];
