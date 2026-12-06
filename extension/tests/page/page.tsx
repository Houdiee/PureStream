import { act } from "react";
import { err, errAsync, ok, okAsync } from "neverthrow";
import { vi } from "vitest";
import { ContentScriptContext } from "wxt/utils/content-script-context";
import { PlatformErr, type Platform } from "../../src/platforms/platform";
import type { Listing, OwnReports, Range, ViewingContext } from "../../src/model";
import type { SeveritySetting } from "../../src/config";
import type { Severity } from "../../src/model";

// A simulated page for what PureStream does the same on every site: PureStream started as on a real page
// (startContent), on a site whose player's time is the content's and whose ads are seen (`ad` shows one),
// with the API's answer given here. Time moves only when `play` or `wait` says so.
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// jsdom lays nothing out, so it has nothing to scroll.
Element.prototype.scrollIntoView ??= () => {};

const episode2: Listing = { kind: "show", title: "Show", season: 1, episode: 2 };
const episode3: Listing = { ...episode2, episode: 3 };

// The player's video, in the page: it plays only as `play` moves it, and seeks at once.
const createVideo = () => {
  const video = document.createElement("video");
  const state = { currentTime: 100, paused: false, duration: 1500 };
  Object.defineProperties(video, {
    currentTime: { get: () => state.currentTime, set: (time: number) => void (state.currentTime = time) },
    duration: { get: () => state.duration, set: (length: number) => void (state.duration = length) },
    // A browser's follows its source once loaded; jsdom loads nothing.
    currentSrc: { get: () => video.getAttribute("src") ?? "" },
    paused: { get: () => state.paused },
    seeking: { get: () => false },
    readyState: { get: () => 4 },
    play: { value: async () => void ((state.paused = false), video.dispatchEvent(new Event("play"))) },
    pause: { value: () => void ((state.paused = true), video.dispatchEvent(new Event("pause"))) },
  });
  video.src = "blob:video";
  document.body.append(video);
  return video;
};

// `readable`: whether the site's title can be read from the start. `forceHover`: a site whose title is read by
// bringing its controls up (Prime Video, Disney+). `skipsLand`: false for a site that never lands PureStream's own seeks.
export const createPage = async ({ community = [] as Range[], readable = true, forceHover = false, skipsLand = true } = {}) => {
  vi.resetModules();
  vi.useFakeTimers({
    toFake: [
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "performance",
      "Date",
    ],
  });
  // The API, through the background: `community` are the first episode's scenes, and every request is kept.
  const asked: ViewingContext[] = [];
  const saved: { context: ViewingContext; reports: OwnReports }[] = [];
  // While set, every save fails as if the API were unreachable.
  let savesFail = false;
  vi.doMock("../../src/messaging", async (original) => ({
    ...(await original<typeof import("../../src/messaging")>()),
    toBackground: (type: string, arg: unknown) => {
      if (type === "PUT_REPORTS")
        return savesFail
          ? errAsync({ tag: "FetchError::Network", cause: "unreachable" })
          : (saved.push(arg as (typeof saved)[number]), okAsync(undefined));
      const context = arg as ViewingContext;
      asked.push(context);
      return okAsync({
        segments: "episode" in context && context.episode === episode2.episode ? community : [],
        own: { upvotes: [], downvotes: [] },
      });
    },
  }));
  const { startContent } = await import("../../src/entrypoints/content/start");
  const { createSession } = await import("../../src/session/session");
  const { updateConfig } = await import("../../src/config");

  const video = createVideo();
  const seekVideo = (time: number) => {
    video.currentTime = time;
    video.dispatchEvent(new Event("seeking"));
    video.dispatchEvent(new Event("seeked"));
  };
  let adShown = false;
  let listing = episode2;
  let titleShown = readable;
  let lengthKnown = true;
  let playerOpen = true;
  const platform = {
    name: "crunchyroll",
    getVideoElement: () => (playerOpen ? ok(video) : err(PlatformErr.VideoNotFound())),
    getListing: () => (titleShown ? ok(listing) : err(PlatformErr.TitleNotFound())),
    timeline: {
      time: () => video.currentTime,
      length: () => (lengthKnown ? ok(video.duration) : err(PlatformErr.LengthNotFound())),
      // A site that never lands PureStream's seeks (`skipsLand` false) only starts them, a moment later as a browser does.
      seek: (_video: unknown, time: number) =>
        skipsLand ? seekVideo(time) : setTimeout(() => video.dispatchEvent(new Event("seeking")), 0),
    },
    ...(forceHover && { forceHover: () => {} }),
    ads: { kind: "detected", playing: () => adShown, contentClock: { kind: "player" } },
  } as unknown as Platform;

  const ctx = new ContentScriptContext("content");
  const session = createSession();
  await act(() => startContent({ ctx, platform, session }));
  // Lets time pass without the video moving (timers and the promises they start).
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  // Until PureStream filters this listing.
  const filtering = async () => {
    for (let tries = 0; session.state.phase !== "active" || session.state.listing !== listing; tries++) {
      if (tries === 20) throw new Error(`PureStream didn't start: ${session.state.phase}`);
      await wait(250);
    }
  };
  if (readable) await filtering();

  const overlay = () => document.querySelector("purestream-ui")?.shadowRoot;
  const buttons = (label: string) =>
    [...(overlay()?.querySelectorAll("button") ?? [])].filter(
      (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
    );

  const page = {
    video,
    asked,
    saved,
    savesFail: (fail: boolean) => void (savesFail = fail),
    wait,
    // The site plays the next episode in the same player: a new source, and the page shows episode 3.
    // The site shows its title from now on.
    showTitle: () => void (titleShown = true),
    // The next episode starting while the page still shows this one's title, and before its length is known (live:
    // Disney+'s comes from its player); then the length, and the page's title for it.
    nextUntitled: () => {
      lengthKnown = false;
      Object.assign(video, { duration: 1400 });
      video.src = "blob:next";
    },
    knowLength: () => void (lengthKnown = true),
    // The player closed, then the same episode opened again, its length not known at first.
    closePlayer: () => void (playerOpen = false),
    reopen: () => {
      playerOpen = true;
      lengthKnown = false;
      video.src = "blob:again";
    },
    retitle: () => void (listing = episode3),
    next: async () => {
      listing = episode3;
      video.src = "blob:next";
      if (readable) await filtering();
    },
    // Plays (or, paused, lets time pass) in frames of 16 ms.
    play: (seconds: number) => {
      for (let t = 0; t < seconds; t += 0.016) {
        if (!video.paused) video.currentTime += 0.016;
        act(() => vi.advanceTimersByTime(16));
      }
    },
    // The viewer pauses or resumes, with the site's own control.
    pause: () => act(() => video.pause()),
    resume: () => act(async () => video.play()),
    // A seek by the site (its keys or scrubber).
    seek: (time: number) => act(() => seekVideo(time)),
    // A key pressed on the page, as the site would get it; `alt` as the viewer holds Alt (Alt+R, Alt+M by the
    // physical key).
    // A key as a US keyboard has it, unless `code` says which key gave it (another layout).
    key: (key: string, { alt = false, shift = false, code }: { alt?: boolean; shift?: boolean; code?: string } = {}) =>
      act(async () => {
        const usCode = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^[0-9]$/.test(key) ? `Digit${key}` : key;
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { key, code: code ?? usCode, altKey: alt, shiftKey: shift, bubbles: true }),
        );
      }),
    // An ad starts or ends.
    ad: (shown: boolean) => void (adShown = shown),
    // Clicks the overlay's `nth` button with this label or text.
    click: async (label: string, nth = 0) => {
      const button = buttons(label)[nth];
      if (!button) throw new Error(`No "${label}" button in the overlay: ${page.text()}`);
      return act(async () => button.click());
    },
    // Pastes text into the overlay's field with this label (React reads the value through the input event).
    paste: (label: string, text: string) =>
      act(async () => {
        const field = overlay()?.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
        if (!field) throw new Error(`No "${label}" field in the overlay: ${page.text()}`);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    // Whether the overlay has a button with this label or text.
    has: (label: string) => buttons(label).length > 0,
    // Whether the overlay's toggle with this label is on.
    pressed: (label: string) => buttons(label)[0]?.getAttribute("aria-pressed") === "true",
    // What the overlay shows, every piece of text spaced apart.
    text: () => {
      const root = overlay();
      if (!root) return "";
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const pieces: string[] = [];
      while (walker.nextNode())
        if (walker.currentNode.parentElement?.tagName !== "STYLE") pieces.push(walker.currentNode.textContent ?? "");
      return pieces.join(" ").replace(/\s+/g, " ").trim();
    },
    // The bar of the toast saying `message`: the element, how long it drains for (null: standing still)
    // and its share while still.
    bar: (message: string) => {
      const toast = [...(overlay()?.querySelectorAll("[data-purestream-toast]") ?? [])].find((t) => t.textContent?.includes(message));
      const element = [...(toast?.querySelectorAll<HTMLElement>("div") ?? [])].find((d) =>
        /purestream-drain|scaleX/.test(d.getAttribute("style") ?? ""),
      );
      if (!element) return null;
      // Read from the attribute: jsdom drops the `animation` shorthand from `element.style`.
      const style = element.getAttribute("style") ?? "";
      const ms = /(\d+(?:\.\d+)?)ms linear/.exec(style)?.[1];
      const still = /transform: scaleX\(([\d.]+)\)/.exec(style)?.[1];
      return { element, drainMs: ms ? Number(ms) : null, share: still ? Number(still) : null };
    },
    // The times the report panel or editor shows, Start then End, as text.
    shownTimes: () => buttons("Jump to this time").map((b) => b.textContent?.trim()),
    // The viewer changes a severity's action in the popup.
    setAction: (severity: Severity, setting: SeveritySetting) =>
      act(() => updateConfig((config) => ({ ...config, severities: { ...config.severities, [severity]: setting } }))),
    // The popup's switches for the question after a scene, and for the skip question.
    setPrompts: (promptsEnabled: boolean) => act(() => updateConfig((config) => ({ ...config, promptsEnabled }))),
    setSkipPrompts: (skipPromptsEnabled: boolean) => act(() => updateConfig((config) => ({ ...config, skipPromptsEnabled }))),
    // The popup's on/off switch.
    setEnabled: (enabled: boolean) => act(() => updateConfig((config) => ({ ...config, enabled }))),
    // The page goes: PureStream stops as on an extension reload, and its key listener answers no more.
    close: () => {
      act(() => ctx.abort());
      session.set({ phase: "idle" });
      document.body.replaceChildren();
      vi.doUnmock("../../src/messaging");
      vi.useRealTimers();
    },
  };
  return page;
};

export type Page = Awaited<ReturnType<typeof createPage>>;
