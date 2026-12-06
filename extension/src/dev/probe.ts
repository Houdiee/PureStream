import { ok, type Result } from "neverthrow";
import { browser } from "wxt/browser";
import { contentClockOf, type OnScreenClock, type Platform } from "../platforms/platform";
import { contentLengthNow, contentTimeNow, seekContent } from "../playback/content-time";
import type { Session } from "../session/session";
import { replying } from "../messaging";
import { currentPanel, PANEL_MARK } from "../ui/overlay/panels";
import { TOAST_MARK } from "../ui/overlay/Toast";

// Started in dev builds only (the content script calls it behind import.meta.env.DEV): the live tests (tests/live/run.ts)
// read what this site's adapter sees and seek through it, so every site runs the same tests. They reach
// PureStream only through here, typed, never by its wording or its logs.

export const PLATFORM_PROBE = "PLATFORM_PROBE";
export const PLATFORM_HOVER = "PLATFORM_HOVER";
export const PLATFORM_SEEK = "PLATFORM_SEEK";
// What the adapter reads, its fake hover, or a seek in content time.
type PlatformTestMessage = { type: typeof PLATFORM_PROBE } | { type: typeof PLATFORM_HOVER } | { type: typeof PLATFORM_SEEK; time: number };

const plain = <T, E extends { tag: string }>(result: Result<T, E>) =>
  result.match(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error: error.tag }),
  );

// The content time the on-screen clock shows: a countdown is the length less what's left.
const shownTime = (clock: OnScreenClock) =>
  clock.read().andThen((shown) => (clock.counts === "up" ? ok(shown) : clock.contentLength().map((length) => length - shown)));

// The overlay: its open panel, the report panel's Start, its toasts, and whether every toast and the panel is
// the topmost thing at its middle, so a click reaches it (a player in the top layer would cover it).
const overlay = () => {
  const host = document.querySelector("purestream-ui");
  const shown = [...(host?.shadowRoot?.querySelectorAll(`[${TOAST_MARK}]:not([data-ending-style]), [${PANEL_MARK}]`) ?? [])];
  const onTop = (e: Element) => {
    const r = e.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === host;
  };
  const panel = currentPanel();
  return {
    panel: panel?.kind ?? null,
    reportStart: panel?.kind === "reportPanel" ? (panel.props.start ?? null) : null,
    toasts: shown.filter((e) => e.hasAttribute(TOAST_MARK)).length,
    onTop: shown.every(onTop),
  };
};

export type PlatformProbe = ReturnType<typeof probe>;

const probe = (platform: Platform, session: Session) => {
  const clock = contentClockOf(platform);
  const found = platform.getVideoElement();
  const video = found.unwrapOr(null);
  const rect = video?.getBoundingClientRect();
  return {
    site: platform.name,
    ads: platform.ads.kind,
    clock: clock.kind,
    forceHover: !!platform.forceHover,
    video: video &&
      rect && {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        paused: video.paused,
        seeking: video.seeking,
        duration: video.duration,
        readyState: video.readyState,
      },
    videoError: found.isErr() ? found.error.tag : null,
    // Which video it is: a new one has another source.
    src: video?.currentSrc ?? null,
    listing: plain(platform.getListing()),
    adPlaying: platform.ads.kind === "detected" ? platform.ads.playing() : null,
    shownClock: clock.kind === "onScreen" ? plain(shownTime(clock)) : null,
    contentTime: contentTimeNow(),
    contentLength: contentLengthNow(),
    session: session.getStatus(),
    overlay: overlay(),
  };
};

const hover = (platform: Platform) => {
  const video = platform.getVideoElement().unwrapOr(null);
  if (video) platform.forceHover?.(video);
  return !!video && !!platform.forceHover;
};

export const listenForPlatformTests = (platform: Platform, session: Session) =>
  browser.runtime.onMessage.addListener(
    replying((msg: PlatformTestMessage) => {
      if (msg.type === PLATFORM_PROBE) return probe(platform, session);
      if (msg.type === PLATFORM_HOVER) return hover(platform);
      if (msg.type === PLATFORM_SEEK) return seekContent(msg.time);
    }),
  );
