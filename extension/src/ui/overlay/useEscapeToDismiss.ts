import { useEffect, useEffectEvent } from "react";

// Esc closes what's open, and only that: the site never sees it while a panel is up (live: Prime Video closed its
// player too). The listener is added once; the latest onDismiss is read when Esc comes.
export const useEscapeToDismiss = (onDismiss: () => void) => {
  const dismiss = useEffectEvent(onDismiss);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
};
