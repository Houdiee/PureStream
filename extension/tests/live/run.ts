#!/usr/bin/env node
// The live tests (tests.ts), on each site's real page in the dev Chrome, through what its adapter sees
// (src/dev/probe.ts, dev builds only). The health check only reads (the video, what's playing, the ad sign, the
// clock); the extensive tests also act as a viewer would. PureStream's requests for scenes are answered here
// (serveScenes): the test episode's from sites.ts, nothing for anything else, so no API is needed. docs/testing.md.
//
//   pnpm run test:health                          the health check on every site in sites.ts
//   pnpm run test:extensive                       the health check, then the extensive tests
//   pnpm run test:health --site netflix        one site (or a comma list)
//   pnpm run test:extensive --only skip,next   some tests

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { styleText } from "node:util";
import { attach, connect, pageTargets, serveScenes, SITE_URLS, tabHandle, type Cdp, type Json } from "./cdp.ts";
import {
  backgroundOf,
  fail,
  scenesFor,
  seconds,
  shown,
  siteHandle,
  sleep,
  untested,
  type Background,
  type Outcome,
  type Probe,
  type SiteHandle,
  type Tab,
} from "./harness.ts";
import { SITES, type SiteName } from "./sites.ts";
import { ALL_TESTS, type LiveTest } from "./tests.ts";

// Only inside functions run in PureStream's background.
declare const chrome: Json;

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const extensive = args.includes("--extensive");
const isSite = (name: string): name is SiteName => name in SITES;
const askedSites = option("--site")?.split(",") ?? Object.keys(SITES);
const chosenSites = askedSites.filter(isSite);
const chosenTests = option("--only")?.split(",");

const TESTS = ALL_TESTS.filter((test) => extensive || !test.extensive);
const NEEDED = ["video", "listing", "clock"];
// Between the extensive tests, as a person testing by hand: Prime Video stalled on seeks in quick bursts.
const BETWEEN_TESTS_MS = 5_000;

// A failure says what the video was doing, so it reads without digging: ", waiting for data" is most likely
// the network, plain "seeking" the player.
const videoState = (p: Probe | null) => {
  if (!p) return "PureStream not answering";
  if (!p.video) return "no video";
  const doing = p.adPlaying ? "an ad" : p.video.seeking ? "seeking" : p.video.paused ? "paused" : "playing";
  return `${doing} at ${seconds(p.contentTime)} s${p.video.readyState < 3 ? ", waiting for data" : ""}`;
};

// A failure is untested only when the test couldn't be carried out: a window that draws no frames (sites wait
// for them; live: Crunchyroll's page data, 10–26 s), or a video gone (the site didn't load). A video stuck
// seeking stays a failure: a seek that never lands is what the adapter is for.
const runTest = async (test: LiveTest, t: SiteHandle): Promise<Outcome> => {
  const outcome = await test.run(t).catch((error: Error) => fail(`threw: ${error.message}`));
  if (outcome.result !== "fail") return outcome;
  if (!(await t.drawing())) return untested("the window drew no frames (covered or minimized): keep it on screen");
  const now = await t.probe();
  if (test.id !== "video" && test.id !== "closed" && !now?.video) return untested("the video was gone: the site didn't load?");
  return { ...outcome, detail: `${outcome.detail} · ${videoState(now)}` };
};

// A failed test can leave a panel open, which would suspend filtering for the next.
const closePanels = async (t: SiteHandle) => {
  for (let i = 0; i < 2 && (await t.probe())?.overlay.panel; i++) {
    await t.tab.key("Escape");
    await sleep(500);
  }
};

// The output: a list per site ending in its totals, then all sites' when there are several. Colour only on a
// terminal (styleText checks, and NO_COLOR).
type Colour = Parameters<typeof styleText>[0];
const MARKS: Record<Outcome["result"], [string, Colour]> = {
  pass: ["✓", "green"],
  fail: ["✗", "red"],
  untested: ["○", "yellow"],
  skip: ["–", "gray"],
};
const COUNTED: Record<Outcome["result"], string> = { pass: "passed", fail: "failed", untested: "untested", skip: "don't apply" };
const NAME_WIDTH = Math.max(...TESTS.map((test) => test.name.length));
const live = process.stdout.isTTY;
const dim = (text: string) => styleText("gray", text);
const took = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};
const totals = (outcomes: Outcome[]) =>
  Object.entries(COUNTED)
    .map(([result, word]) => [outcomes.filter((o) => o.result === result).length, word] as const)
    .filter(([n]) => n)
    .map(([n, word]) => `${n} ${word}`)
    .join(" · ");
// The totals, green or red, and how long they took.
const summary = (outcomes: Outcome[], since: number) =>
  `${styleText(outcomes.some((o) => o.result === "fail") ? "red" : "green", totals(outcomes))} ${dim(`· ${took(Date.now() - since)}`)}`;
const mark = (result: Outcome["result"]) => styleText(MARKS[result][1], MARKS[result][0]);
// Shown while a test runs, on a terminal; its result takes the line.
const running = (test: LiveTest) => live && process.stdout.write(dim(`  · ${test.name}`));
const report = (test: LiveTest, { result, detail }: Outcome, ms?: number) => {
  if (live) process.stdout.write("\r\x1b[2K");
  const time = ms === undefined ? "" : took(ms);
  console.log(`  ${mark(result)} ${test.name.padEnd(NAME_WIDTH)}  ${dim(time.padStart(6))}  ${result === "skip" ? dim(detail) : detail}`);
};

const runSite = async (background: Background, tab: Tab, name: SiteName): Promise<Outcome[]> => {
  const t = siteHandle(background, tab, name);
  const started = Date.now();
  console.log(`\n${styleText("bold", name)}  ${dim(shown(t.site.episode.listing))}`);
  // The whole site, when it can't run: one line instead of one per test.
  const notRun = (outcome: Outcome) => {
    console.log(`  ${mark(outcome.result)} ${outcome.detail}`);
    return TESTS.map(() => outcome);
  };
  // The site's test episode first: it tells what applies to the site.
  await t.goto(t.site.episode.url);
  if (t.site.episode.play) await t.start(t.site.episode.play);
  const answered = await t.waitFor(() => true, 30_000);
  if (!answered) return notRun(fail("PureStream didn't answer: load the dev build (pnpm run dev), with the site signed in"));
  // Live: WXT rebuilt the content script, and Chrome kept giving pages the old one until PureStream reloaded.
  if (!answered.overlay) return notRun(fail("the page has an older build than these tests: pnpm run live reload-extension"));
  const plays = await t.pagePlays();
  if (plays !== "playing")
    return notRun(
      untested(`the test episode ${plays === "missing" ? "didn't load" : "didn't play"}: still on the site, free, signed in? (sites.ts)`),
    );
  const results: Record<string, Outcome> = {};
  for (const test of TESTS) {
    if (chosenTests && !chosenTests.includes(test.id)) continue;
    const reason = test.applies?.(t.probed ?? answered);
    // An extensive test acts on the episode the health check found, read and timed: it can't run without it.
    const missing = test.extensive ? (test.needs ?? NEEDED).filter((id) => results[id] && results[id].result !== "pass") : [];
    if (reason || missing.length) {
      const needed = missing.map((id) => ALL_TESTS.find((other) => other.id === id)?.name ?? id).join(", ");
      const outcome: Outcome = reason ? { result: "skip", detail: reason } : untested(`needs ${needed} first`);
      results[test.id] = outcome;
      report(test, outcome);
      continue;
    }
    running(test);
    const testStarted = Date.now();
    const outcome = await runTest(test, t);
    results[test.id] = outcome;
    report(test, outcome, Date.now() - testStarted);
    await closePanels(t);
    if (extensive) await sleep(BETWEEN_TESTS_MS);
  }
  console.log(`  ${summary(Object.values(results), started)}`);
  // Nothing left playing.
  await t.goto(t.site.origin);
  return Object.values(results);
};

// What the run needs before it starts, each with what to do about it.
const preflight = () => {
  const unknown = askedSites.filter((name) => !isSite(name));
  if (unknown.length) throw new Error(`No test config for ${unknown.join(", ")} (tests/live/sites.ts)`);
  const notHere = chosenTests?.filter((id) => !TESTS.some((test) => test.id === id)) ?? [];
  const onlyExtensive = notHere.filter((id) => ALL_TESTS.some((test) => test.id === id));
  if (onlyExtensive.length) throw new Error(`${onlyExtensive.join(", ")}: extensive tests, run with pnpm run test:extensive`);
  if (notHere.length) throw new Error(`No test ${notHere.join(", ")}: the tests are ${TESTS.map((test) => test.id).join(", ")}`);
};

// The streaming site's tab, opened if there isn't one, and brought to the front.
const siteTab = async (cdp: Cdp) => {
  const open = (await pageTargets(cdp)).find((t) => SITE_URLS.test(t.url));
  const first = chosenSites[0] ?? "netflix";
  const targetId: string = open?.targetId ?? (await cdp.send("Target.createTarget", { url: SITES[first].episode.url })).targetId;
  await cdp.send("Target.activateTarget", { targetId });
  return tabHandle(cdp, await attach(cdp, targetId));
};

// The viewer's settings, put back after the run: it runs on the defaults, which some tests change.
const viewerConfig = (background: Background) =>
  background.run(() => chrome.storage.sync.get("config").then(({ config }: { config?: object }) => config ?? null));
const restore = (background: Background, config: object | null) =>
  background.run((config: object | null) => (config ? chrome.storage.sync.set({ config }) : chrome.storage.sync.remove("config")), config);

// The viewer's own settings, on disk while the tests run on the defaults: a run cut short (Chrome closed, Node killed)
// leaves them here, and the next run puts them back instead of taking the defaults for them.
const SAVED_CONFIG = new URL("../../.browser-data/live-tests-saved-config.json", import.meta.url);

const main = async () => {
  preflight();
  const started = Date.now();
  console.log(`${styleText("bold", "PureStream live tests")}  ${dim(`${extensive ? "extensive" : "health"} · ${chosenSites.join(", ")}`)}`);
  const cdp = await connect();
  const scenes = await serveScenes(cdp, scenesFor);
  const background = backgroundOf(cdp);
  const saved: object | null = existsSync(SAVED_CONFIG)
    ? JSON.parse(readFileSync(SAVED_CONFIG, "utf8")).config
    : await viewerConfig(background);
  writeFileSync(SAVED_CONFIG, JSON.stringify({ config: saved }));
  let putBack: Promise<void> | null = null;
  const restoreOnce = () => (putBack ??= restore(background, saved).then(() => rmSync(SAVED_CONFIG, { force: true })));
  // Ctrl+C: the settings go back before the run stops.
  process.once("SIGINT", () => {
    console.log(dim("\nstopped: putting your settings back"));
    void restoreOnce().finally(() => process.exit(130));
  });
  await background.run(() => chrome.storage.sync.remove("config"));
  try {
    const tab = await siteTab(cdp);
    const outcomes: Outcome[] = [];
    for (const name of chosenSites) outcomes.push(...(await runSite(background, tab, name)));
    if (chosenSites.length > 1) console.log(`\n${styleText("bold", "all sites")}  ${summary(outcomes, started)}`);
    if (outcomes.some((o) => o.result === "fail")) process.exitCode = 1;
  } finally {
    await restoreOnce();
    await background.close();
    await scenes.done();
    cdp.close();
  }
};

main().catch((error: Error) => {
  console.error(styleText("red", error.message));
  process.exit(1);
});
