import type { ContentScriptContext } from "wxt/utils/content-script-context";
import { useEffect, useEffectEvent } from "react";
import { adPlaying, type Platform } from "../../platforms/platform";
import { markContentTime } from "../../playback/content-time";
import type { Session } from "../../session/session";
import { openReportPanel, toggleSceneManager } from "./panels";
import { hundredths } from "../../time";
import { createLogger } from "../../logger";
import { toast } from "../../toast";
import { REPORT_KEY } from "../shared/Kbd";

const log = createLogger("shortcuts");

// The time of an Alt+R press, to the hundredth: placed once the clock is read if it's being read. An ad
// or a seek before then loses it, and the viewer is told.
export const markedTime = () =>
  markContentTime().then((time) => {
    if (time === null) toast.warn(`Couldn't mark the time. Press ${REPORT_KEY} again`);
    return time === null ? null : hundredths(time);
  });

type KeyHandler = (key: string) => boolean;
// The latest opened takes the keys; one closing gives them back to the one before (the skip question under the report
// panel).
const handlers: KeyHandler[] = [];
const topHandler = (): KeyHandler | undefined => handlers[handlers.length - 1];

// The report panel's editor, or the skip question's severity choice, takes the keys while it's open.
export const useReportKeys = (handle: KeyHandler | null) => {
  const onKey = useEffectEvent((key: string) => handle?.(key) ?? false);
  const active = handle !== null;
  useEffect(() => {
    if (!active) return;
    const registered: KeyHandler = (key) => onKey(key);
    handlers.push(registered);
    return () => {
      const at = handlers.indexOf(registered);
      if (at >= 0) handlers.splice(at, 1);
    };
  }, [active]);
};

const typing = (e: KeyboardEvent) => {
  const target = e.composedPath()[0] as HTMLElement | undefined;
  return !!target && (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA");
};

// Alt+M opens or closes the scene manager. Alt+R marks a scene: it opens the report panel with the
// start at the current time, then sets the end; not during an ad, which has no content time. Once both
// are set, 1, 2 or 3 submits at that severity.
const DIGITS: Record<string, string> = {
  Digit1: "1",
  Digit2: "2",
  Digit3: "3",
  Numpad1: "1",
  Numpad2: "2",
  Numpad3: "3",
};

export const listenForShortcuts = (ctx: ContentScriptContext, session: Session, platform: Platform) =>
  ctx.addEventListener(
    window,
    "keydown",
    (e) => {
      const scenes = session.activeScenes();
      // 1, 2 and 3 by the key's place, so they work where the digits need Shift (AZERTY) or on the number pad.
      const digit = DIGITS[e.code];
      if (!scenes || typing(e) || e.ctrlKey || e.metaKey || (e.shiftKey && !digit)) return;
      // The physical key: on a Mac, Option+R types "®".
      if (e.altKey && e.code === "KeyM") {
        toggleSceneManager({ platform, scenes });
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const key = e.altKey ? (e.code === "KeyR" ? "mark" : null) : (digit ?? e.key);
      if (!key) return;
      if (key === "mark" && adPlaying(platform)) return void log.info("Alt+R during an ad, ignored");
      // What holds the keys goes first; Alt+R it doesn't take opens the report panel.
      let handled = topHandler()?.(key) ?? false;
      if (!handled && key === "mark") {
        void markedTime().then((start) => {
          if (start !== null && session.activeScenes() === scenes) openReportPanel({ platform, scenes, start });
        });
        handled = true;
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true },
  );
