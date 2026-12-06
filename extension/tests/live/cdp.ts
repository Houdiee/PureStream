// The DevTools connection to the dev Chrome (`pnpm run chrome`, port 9222), shared by run.ts (the live
// tests) and drive.ts (by hand). It reads the site's page from an isolated world, so the page itself is
// left as it is, and sends clicks and keys through Chrome's own input, as a viewer's would be.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { API_URLS } from "../../src/urls.ts";

const PORT = process.env.CDP_PORT ?? 9222;
export const SITE_URLS =
  /netflix\.com|primevideo\.com|hbomax\.com|max\.com|disneyplus\.com|paramountplus\.com|crunchyroll\.com|tv\.apple\.com/;
const PROFILE = fileURLToPath(new URL("../../.browser-data/chrome/Default/", import.meta.url));

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A DevTools result: plain JSON, read only for the few fields each caller needs.
export type Json = any;
type Listener = (params: Json, sessionId?: string) => void;

// Past anything a call waits for: a page load, a promise evaluated in the page, and leaving HBO Max, which can hold a
// navigation for about 5 minutes (live).
const SEND_TIMEOUT_MS = 10 * 60_000;

export const connect = async () => {
  const version = await fetch(`http://127.0.0.1:${PORT}/json/version`)
    .then((r) => r.json())
    .catch(() => {
      throw new Error(`No dev Chrome on port ${PORT}: start it with pnpm run chrome`);
    });
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("Couldn't connect to the browser"));
  });
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: Json) => void; reject: (error: Error) => void }>();
  // Every listener for an event hears it (each tab handle its own dialogs); each checks the session it's for.
  const listeners = new Map<string, Listener[]>();
  // Chrome gone: every call still waiting fails, so the run ends with its report instead of hanging.
  ws.onclose = () => {
    for (const { reject } of pending.values()) reject(new Error("The browser closed the DevTools connection"));
    pending.clear();
  };
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.method) for (const listener of listeners.get(message.method) ?? []) listener(message.params, message.sessionId);
    const waiting = message.id && pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if (message.error) waiting.reject(new Error(message.error.message));
    else waiting.resolve(message.result);
  };
  const send = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<Json>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} got no answer in ${SEND_TIMEOUT_MS / 1000} s`));
      }, SEND_TIMEOUT_MS);
      const settle =
        <T>(done: (value: T) => void) =>
        (value: T) => {
          clearTimeout(timer);
          done(value);
        };
      pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
    });
  const on = (method: string, listener: Listener) => void listeners.set(method, [...(listeners.get(method) ?? []), listener]);
  return { send, on, version, close: () => ws.close() };
};

export type Cdp = Awaited<ReturnType<typeof connect>>;
export type Target = { targetId: string; type: string; url: string; title: string };

export const attach = async (cdp: Cdp, targetId: string): Promise<string> =>
  (await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;

export const pageTargets = async (cdp: Cdp): Promise<Target[]> =>
  (await cdp.send("Target.getTargets")).targetInfos.filter((t: Target) => t.type === "page");

export const sitePage = async (cdp: Cdp, match?: string) => {
  const page = (await pageTargets(cdp)).find((t) => (match ? t.url.includes(match) : SITE_URLS.test(t.url)));
  if (!page) throw new Error(match ? `No tab with "${match}" in its URL` : "No streaming site tab open");
  return { page, sessionId: await attach(cdp, page.targetId) };
};

// An isolated world: the page's DOM, none of its scripts.
export const isolatedWorld = async (cdp: Cdp, sessionId: string): Promise<number> => {
  const { frameTree } = await cdp.send("Page.getFrameTree", {}, sessionId);
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "live" }, sessionId);
  return executionContextId;
};

// Code for a page or PureStream as a function, sent with its JSON arguments: it can't use anything from here.
export const call = <A extends any[]>(fn: (...args: A) => unknown, ...args: A) => `(${fn})(...${JSON.stringify(args)})`;

export const evaluate = async (cdp: Cdp, sessionId: string, expression: string, contextId?: number): Promise<Json> => {
  const { result, exceptionDetails } = await cdp.send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true, ...(contextId && { contextId }) },
    sessionId,
  );
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};

const findWorker = async (cdp: Cdp): Promise<Target | undefined> =>
  (await cdp.send("Target.getTargets")).targetInfos.find(
    (t: Target) => t.type === "service_worker" && t.url.startsWith("chrome-extension://"),
  );

// PureStream's background, or its popup page opened in a background tab while the worker sleeps.
export const extensionSession = async (cdp: Cdp) => {
  const worker = await findWorker(cdp);
  if (worker) {
    const sessionId = await attach(cdp, worker.targetId);
    return { sessionId, done: () => cdp.send("Target.detachFromTarget", { sessionId }) };
  }
  const settings = ["Secure Preferences", "Preferences"].flatMap((file) => {
    const preferences = JSON.parse(readFileSync(PROFILE + file, "utf8"));
    return Object.entries<{ path?: string }>(preferences.extensions?.settings ?? {});
  });
  const id = settings.find(([, s]) => s.path?.includes("PureStream"))?.[0];
  if (!id) throw new Error("PureStream isn't loaded in the dev browser");
  const { targetId } = await cdp.send("Target.createTarget", { url: `chrome-extension://${id}/popup.html`, background: true });
  await sleep(500);
  return { sessionId: await attach(cdp, targetId), done: () => cdp.send("Target.closeTarget", { targetId }) };
};

// Evaluates in PureStream's background (chrome.* available).
export const inExtension = async (cdp: Cdp, expression: string) => {
  const extension = await extensionSession(cdp);
  try {
    return await evaluate(cdp, extension.sessionId, expression);
  } finally {
    await extension.done();
  }
};

// PureStream's API as the dev build calls it: the live tests run on the dev build.
export const API_URL = API_URLS.dev;

// A session on PureStream's background worker itself, woken by a message from its popup page if it sleeps.
export const workerSession = async (cdp: Cdp) => {
  let worker = await findWorker(cdp);
  if (!worker) await inExtension(cdp, "chrome.runtime.sendMessage({}).catch(() => {})");
  for (let i = 0; i < 20 && !worker; i++) {
    await sleep(100);
    worker = await findWorker(cdp);
  }
  if (!worker) throw new Error("PureStream's background didn't start: is it loaded in the dev browser?");
  return attach(cdp, worker.targetId);
};

// Answers PureStream's requests for an episode's scenes inside its own worker, in place of the API, as other
// people's: `scenesFor(url)` gives a request's scenes ([] for none). Nothing else it sends is touched.
export const serveScenes = async (cdp: Cdp, scenesFor: (url: URL) => object[]) => {
  const sessionId = await workerSession(cdp);
  cdp.on("Fetch.requestPaused", ({ requestId, request }, from) => {
    if (from !== sessionId) return;
    if (request.method !== "GET") return void cdp.send("Fetch.continueRequest", { requestId }, sessionId);
    const body = JSON.stringify({ segments: scenesFor(new URL(request.url)), own: { upvotes: [], downvotes: [] } });
    const headers = [
      { name: "Content-Type", value: "application/json" },
      { name: "Access-Control-Allow-Origin", value: "*" },
    ];
    void cdp.send(
      "Fetch.fulfillRequest",
      { requestId, responseCode: 200, responseHeaders: headers, body: Buffer.from(body).toString("base64") },
      sessionId,
    );
  });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: `${API_URL}listings/*/segments*` }] }, sessionId);
  return { done: () => cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {}) };
};

const formatArg = (arg: unknown) => (typeof arg === "string" ? arg : JSON.stringify(arg));
// PureStream's stored log entry (src/logger.ts).
export type LogEntry = { timestamp: number; level: string; namespace: string; args: unknown[] };
export const formatEntry = (e: LogEntry) =>
  `[${new Date(e.timestamp).toISOString()}] [${e.level.toUpperCase()}] [${e.namespace}] ${e.args.map(formatArg).join(" ")}`;

const KEYS: Record<string, [key: string, code: string, keyCode: number]> = {
  Space: [" ", "Space", 32],
  Enter: ["Enter", "Enter", 13],
  Escape: ["Escape", "Escape", 27],
  ArrowLeft: ["ArrowLeft", "ArrowLeft", 37],
  ArrowRight: ["ArrowRight", "ArrowRight", 39],
  ArrowUp: ["ArrowUp", "ArrowUp", 38],
  ArrowDown: ["ArrowDown", "ArrowDown", 40],
};
const MODIFIERS: Record<string, [bit: number, key: string, code: string, keyCode: number]> = {
  Alt: [1, "Alt", "AltLeft", 18],
  Control: [2, "Control", "ControlLeft", 17],
  Shift: [8, "Shift", "ShiftLeft", 16],
};
const keyOf = (name: string): [string, string, number] => {
  const known = KEYS[name];
  if (known) return known;
  if (/^[a-z]$/i.test(name)) return [name.toLowerCase(), `Key${name.toUpperCase()}`, name.toUpperCase().charCodeAt(0)];
  if (/^[0-9]$/.test(name)) return [name, `Digit${name}`, name.charCodeAt(0)];
  throw new Error(`Unknown key ${name}`);
};

// Modifiers go down first and up last, as a person presses them.
export const pressKey = async (cdp: Cdp, sessionId: string, combo: string) => {
  const parts = combo.split("+");
  const mods = parts.slice(0, -1).map((m) => {
    const modifier = MODIFIERS[m === "Ctrl" ? "Control" : m];
    if (!modifier) throw new Error(`Unknown modifier ${m}`);
    return modifier;
  });
  const [key, code, keyCode] = keyOf(parts.at(-1) ?? "");
  let modifiers = 0;
  for (const [bit, mKey, mCode, mKeyCode] of mods) {
    modifiers |= bit;
    await cdp.send(
      "Input.dispatchKeyEvent",
      { type: "rawKeyDown", key: mKey, code: mCode, windowsVirtualKeyCode: mKeyCode, modifiers },
      sessionId,
    );
  }
  const text = modifiers & 3 || key.length !== 1 ? undefined : key;
  const base = { key, code, windowsVirtualKeyCode: keyCode, modifiers };
  await cdp.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text && { text }) }, sessionId);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base }, sessionId);
  for (const [bit, mKey, mCode, mKeyCode] of mods.reverse()) {
    modifiers &= ~bit;
    await cdp.send(
      "Input.dispatchKeyEvent",
      { type: "keyUp", key: mKey, code: mCode, windowsVirtualKeyCode: mKeyCode, modifiers },
      sessionId,
    );
  }
};

export const click = async (cdp: Cdp, sessionId: string, x: number, y: number) => {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sessionId);
};

// One tab: read from an isolated world (made again after a navigation), with real input.
type ClickOptions = { reveal?: boolean; scroll?: boolean; text?: string | string[] };

export const tabHandle = (cdp: Cdp, sessionId: string) => {
  let world: number | null = null;
  // "Leave site?" when navigating away from a playing video (live: Apple TV's) blocks the tab until answered.
  cdp.on("Page.javascriptDialogOpening", ({ type }, from) => {
    if (from === sessionId && type === "beforeunload") void cdp.send("Page.handleJavaScriptDialog", { accept: true }, sessionId);
  });
  void cdp.send("Page.enable", {}, sessionId);
  const evaluateIn = async (expression: string): Promise<Json> => {
    world ??= await isolatedWorld(cdp, sessionId);
    return evaluate(cdp, sessionId, expression, world).catch(async () => {
      const fresh = await isolatedWorld(cdp, sessionId);
      world = fresh;
      return evaluate(cdp, sessionId, expression, fresh);
    });
  };
  const tab = {
    sessionId,
    evaluate: evaluateIn,
    inPage: <A extends any[]>(fn: (...args: A) => unknown, ...args: A): Promise<Json> => evaluateIn(call(fn, ...args)),
    navigate: async (url: string) => {
      world = null;
      await cdp.send("Page.navigate", { url }, sessionId);
    },
    move: (x: number, y: number) => cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId),
    click: (x: number, y: number) => click(cdp, sessionId, x, y),
    key: (combo: string) => pressKey(cdp, sessionId, combo),
    // The middle of the largest video, or of the page without one.
    videoMiddle: (): Promise<[number, number]> =>
      tab.inPage(() => {
        const [r] = [...document.querySelectorAll("video")]
          .map((v) => v.getBoundingClientRect())
          .sort((a, b) => b.width * b.height - a.width * a.height);
        return r?.width ? [r.left + r.width / 2, r.top + r.height / 2] : [innerWidth / 2, innerHeight / 2];
      }),
    // Clicks the middle of the first element on screen matching `selector` (and with one of `text`, if given);
    // false when there's none.
    // `reveal`: a mouse move over the video first, for controls shown on hover. `scroll`: into view first
    // (it can scroll a player's own box too: live, Paramount+).
    clickSelector: async (selector: string, { reveal = false, scroll = false, text }: ClickOptions = {}): Promise<boolean> => {
      if (reveal) {
        const [x, y] = await tab.videoMiddle();
        await tab.move(x, y);
        await tab.move(x + 8, y + 4);
        await sleep(300);
      }
      const find = (selector: string, scroll: boolean, text: string | string[] | undefined) => {
        // Inside open shadow roots too (Disney+ keeps its controls there).
        const all = (root: ParentNode): Element[] => [
          ...root.querySelectorAll(selector),
          ...[...root.querySelectorAll("*")].flatMap((e) => (e.shadowRoot ? all(e.shadowRoot) : [])),
        ];
        const shown = all(document).find((e) => {
          const r = e.getBoundingClientRect();
          return (
            r.width > 0 &&
            r.height > 0 &&
            getComputedStyle(e).visibility !== "hidden" &&
            (!text || [text].flat().includes(e.textContent?.trim() ?? ""))
          );
        });
        if (scroll) shown?.scrollIntoView({ block: "center" });
        const r = shown?.getBoundingClientRect();
        return r ? [r.left + r.width / 2, r.top + r.height / 2] : null;
      };
      if (scroll && (await tab.inPage(find, selector, true, text))) await sleep(300);
      const at = await tab.inPage(find, selector, false, text);
      if (at) await tab.click(at[0], at[1]);
      return !!at;
    },
  };
  return tab;
};
