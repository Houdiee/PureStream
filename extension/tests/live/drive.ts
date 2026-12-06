#!/usr/bin/env node
// Drives the dev Chrome (`pnpm run chrome`, DevTools port 9222) by hand: `pnpm run live <command>`, with no
// command for the list. docs/testing.md. The site's tab is read from an isolated world unless --main is given;
// `--page <text>` picks the tab whose URL contains <text> (default: the streaming site).

import { appendFileSync, writeFileSync } from "node:fs";
import {
  API_URL,
  call,
  connect,
  evaluate,
  formatEntry,
  inExtension,
  pageTargets,
  serveScenes,
  sitePage,
  sleep,
  tabHandle,
  workerSession,
  type Cdp,
  type Json,
  type LogEntry,
} from "./cdp.ts";

// Only inside functions run in PureStream's background.
declare const chrome: Json;

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const has = (name: string) => {
  const i = args.indexOf(name);
  if (i === -1) return false;
  args.splice(i, 1);
  return true;
};
const print = (value: unknown) => console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));

const pageMatch = flag("--page");
const inMain = has("--main");
const since = flag("--since");
const grep = flag("--grep");
const hover = has("--hover");

// The site's tab, as the tests use it; `main` evaluates in the page's own world instead.
const siteTab = async (cdp: Cdp) => {
  const { page, sessionId } = await sitePage(cdp, pageMatch);
  const tab = tabHandle(cdp, sessionId);
  return { page, tab, evaluate: (expression: string) => (inMain ? evaluate(cdp, sessionId, expression) : tab.evaluate(expression)) };
};

type Command = { usage: string; run: (cdp: Cdp, args: string[]) => Promise<unknown> };
// A command's argument, or why it's missing.
const needed = (value: string | undefined, what: string) => {
  if (value === undefined) throw new Error(`Missing ${what}`);
  return value;
};

const COMMANDS: Record<string, Command> = {
  version: {
    usage: "the browser, and the site's tab",
    run: async (cdp) => {
      console.log(cdp.version.Browser);
      const site = await siteTab(cdp).catch(() => null);
      if (site) console.log(site.page.url);
    },
  },
  pages: {
    usage: "the open tabs",
    run: async (cdp) => {
      for (const t of await pageTargets(cdp)) console.log(t.targetId, t.url, "|", t.title);
    },
  },
  eval: {
    usage: "<js> [--main]: evaluate in the site's tab (--main: the page's own world)",
    run: async (cdp, rest) => print(await (await siteTab(cdp)).evaluate(rest.join(" "))),
  },
  record: {
    usage: "<seconds> <file> <js> [--main] [--hover]: evaluate once a second, appending JSON lines; --hover moves the mouse every 3 s",
    run: async (cdp, [seconds, file, ...expression]) => {
      const { tab, evaluate } = await siteTab(cdp);
      for (let sample = 0, end = Date.now() + Number(seconds) * 1000; Date.now() < end; sample++) {
        if (hover && sample % 3 === 0) {
          const [x, y] = await tab.videoMiddle();
          await tab.move(x + (sample % 2 ? 12 : -12), y);
        }
        const value = await evaluate(expression.join(" ")).catch((error: Error) => ({ error: error.message }));
        appendFileSync(needed(file, "the file"), JSON.stringify({ t: new Date().toISOString(), v: value }) + "\n");
        await sleep(1000);
      }
    },
  },
  frames: {
    usage: "animation frames the site's tab draws in 2 s (0: a covered window)",
    run: async (cdp) =>
      print(
        await (
          await siteTab(cdp)
        ).tab.inPage(
          () =>
            new Promise((resolve) => {
              let frames = 0;
              const start = performance.now();
              const count = () => (frames++, performance.now() - start < 2000 && requestAnimationFrame(count));
              requestAnimationFrame(count);
              setTimeout(() => resolve({ framesIn2s: frames, visibility: document.visibilityState }), 2100);
            }),
        ),
      ),
  },
  goto: { usage: "<url>: open it in the site's tab", run: async (cdp, [url]) => (await siteTab(cdp)).tab.navigate(needed(url, "the URL")) },
  shot: {
    usage: "<file.png>: a screenshot of the site's tab",
    run: async (cdp, [file]) => {
      const { tab } = await siteTab(cdp);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, tab.sessionId);
      writeFileSync(needed(file, "the file"), Buffer.from(data, "base64"));
      console.log(file);
    },
  },
  key: {
    usage: "<combo>: a key press (Space, ArrowRight, Escape, Alt+R, Alt+M, 1, k...)",
    run: async (cdp, [combo]) => (await siteTab(cdp)).tab.key(needed(combo, "the key")),
  },
  move: {
    usage: "<x> <y>: the mouse, in the tab's CSS pixels",
    run: async (cdp, [x, y]) => (await siteTab(cdp)).tab.move(Number(x), Number(y)),
  },
  click: {
    usage: "<x> <y>: a click, in the tab's CSS pixels",
    run: async (cdp, [x, y]) => (await siteTab(cdp)).tab.click(Number(x), Number(y)),
  },
  "click-el": {
    usage: "<selector>: scrolls the first one on the page into view and clicks its middle",
    run: async (cdp, rest) => {
      if (!(await (await siteTab(cdp)).tab.clickSelector(rest.join(" "), { scroll: true })))
        throw new Error(`Nothing matches ${rest.join(" ")}`);
      console.log("clicked");
    },
  },
  logs: {
    usage: '[--since <minutes>] [--grep <text>]: PureStream\'s stored logs, as "Copy logs" gives them',
    run: async (cdp) => {
      const entries = await inExtension(
        cdp,
        call(() => chrome.storage.local.get("debugLogs").then((r: { debugLogs?: unknown[] }) => r.debugLogs ?? [])),
      );
      const from = since ? Date.now() - Number(since) * 60000 : 0;
      for (const line of (entries as LogEntry[]).filter((e) => e.timestamp >= from).map(formatEntry))
        if (!grep || line.includes(grep)) console.log(line);
    },
  },
  ext: {
    usage: "<js>: evaluate in PureStream's background (chrome.* available)",
    run: async (cdp, rest) => print(await inExtension(cdp, rest.join(" "))),
  },
  cover: {
    usage: '<seconds>: a full-screen blank window over the dev one: the page draws no frames, still "visible"',
    run: async (cdp, [seconds = 15]) => {
      // Only a full-screen window is sure to cover it: the window manager may place a smaller one elsewhere.
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank#cover", newWindow: true });
      const { windowId } = await cdp.send("Browser.getWindowForTarget", { targetId });
      await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "fullscreen" } });
      console.log(`covered for ${seconds} s`);
      await sleep(Number(seconds) * 1000);
      await cdp.send("Target.closeTarget", { targetId });
      console.log("uncovered");
    },
  },
  "api-down": {
    usage: "<seconds>: PureStream's requests to the API fail as if it were down (its own worker only)",
    run: async (cdp, [seconds = 30]) => {
      const sessionId = await workerSession(cdp);
      let failed = 0;
      cdp.on("Fetch.requestPaused", ({ requestId }: { requestId: string }, from) => {
        if (from !== sessionId) return;
        failed++;
        void cdp.send("Fetch.failRequest", { requestId, errorReason: "ConnectionRefused" }, sessionId);
      });
      await cdp.send("Fetch.enable", { patterns: [{ urlPattern: `${API_URL}*` }] }, sessionId);
      console.log(`API down for ${seconds} s`);
      await sleep(Number(seconds) * 1000);
      await cdp.send("Fetch.disable", {}, sessionId);
      console.log(`API back: ${failed} requests failed`);
    },
  },
  scenes: {
    usage: "<seconds> <json>: PureStream's requests for scenes, whatever is playing, get [[start, end, severity], ...] as other people's",
    run: async (cdp, [seconds, json]) => {
      const scenes = JSON.parse(json ?? "null");
      if (!Number(seconds) || !Array.isArray(scenes)) throw new Error('Usage: scenes <seconds> "[[start, end, severity], ...]"');
      let asked = 0;
      const served = await serveScenes(cdp, () => (asked++, scenes.map(([start, end, severity]: number[]) => ({ start, end, severity }))));
      console.log(`Serving ${scenes.length} scenes for ${seconds} s: reload the site's tab to fetch them`);
      await sleep(Number(seconds) * 1000);
      await served.done();
      console.log(`Done: ${asked} requests answered`);
    },
  },
  "reload-extension": {
    usage: "PureStream reloads itself from its folder (then reload the site's tab)",
    run: async (cdp) => {
      // The background goes away with the reload, so its answer never comes.
      await Promise.race([inExtension(cdp, "chrome.runtime.reload()").catch(() => {}), sleep(1500)]);
      console.log("reloaded");
    },
  },
  tab: {
    usage: "new <url> | activate <url-part> | close <targetId>",
    run: async (cdp, [action, value]) => {
      if (action === "new") return console.log((await cdp.send("Target.createTarget", { url: needed(value, "the URL") })).targetId);
      if (action === "close") return (await cdp.send("Target.closeTarget", { targetId: value }), console.log("closed"));
      const page = action === "activate" && value !== undefined && (await pageTargets(cdp)).find((t) => t.url.includes(value));
      if (!page)
        throw new Error(
          action === "activate" ? `No tab with "${value}" in its URL` : "tab new <url> | activate <url-part> | close <targetId>",
        );
      await cdp.send("Target.activateTarget", { targetId: page.targetId });
      console.log("activated", page.url);
    },
  },
};

const main = async () => {
  const [name, ...rest] = args;
  const command = name === undefined ? undefined : COMMANDS[name];
  if (!command) {
    for (const [name, { usage }] of Object.entries(COMMANDS)) console.log(`  ${name.padEnd(17)} ${usage}`);
    return;
  }
  const cdp = await connect();
  try {
    await command.run(cdp, rest);
  } finally {
    cdp.close();
  }
};

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
