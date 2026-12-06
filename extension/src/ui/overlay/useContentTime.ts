import { useEffect, useState } from "react";
import { contentTimeNow } from "../../playback/content-time";

// Shown in whole seconds, so a few reads a second are enough.
const POLL_MS = 250;

// The content's time (ads left out), polled: the last one known, and whether it's known right now.
export const useContentTime = () => {
  const [state, setState] = useState(() => {
    const now = contentTimeNow();
    return { time: now ?? 0, known: now !== null };
  });

  useEffect(() => {
    const timer = setInterval(() => {
      const now = contentTimeNow();
      // The same state when nothing changed (paused), so nothing renders again.
      setState((last) =>
        now === null
          ? last.known
            ? { ...last, known: false }
            : last
          : last.known && last.time === now
            ? last
            : { time: now, known: true },
      );
    }, POLL_MS);
    return () => clearInterval(timer);
  }, []);

  return state;
};
