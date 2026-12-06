import { getItem, setItem } from "../io";
import { DONATE_URL } from "../url";
import type { ViewingContext } from "../model";
import { toast } from "../toast";
import { currentPanel } from "../ui/overlay/panels";

// Asking for donations, rarely: once every TITLES_PER_ASK titles watched (by use, not by time). Nothing leaves the
// browser: only a count and the last title counted are kept.

const openDonate = () => {
  window.open(DONATE_URL, "_blank", "noopener");
};

// Titles (episodes or movies) between asks.
export const TITLES_PER_ASK = 40;
// A title counts once it has played this long, so opening one briefly doesn't.
export const WATCHED_MS = 5 * 60 * 1000;
const CHECK_MS = 5000;

// The count, the last title counted (a reload doesn't count it again) and an ask still owed (nothing
// could be asked when it came due: a scene's toast or a panel was up).
type DonationState = { watched: number; last: string | null; owed: boolean };
const KEY = "local:donation";
const load = () =>
  getItem<DonationState>(KEY)
    .map((stored) => ({ watched: 0, last: null, owed: false, ...stored }))
    .unwrapOr({ watched: 0, last: null, owed: false });
const save = (state: DonationState) => void setItem(KEY, state);

const titleKey = (c: ViewingContext) =>
  c.kind === "show" ? `${c.platform}:${c.title}:${c.season}:${c.episode}` : `${c.platform}:${c.title}`;

// Only when nothing else is on screen: never over a scene's toast, a question or a panel.
const ask = () => {
  if (toast.anyOpen() || currentPanel() !== null) return false;
  let id = "";
  id = toast.question(
    "Enjoying PureStream?",
    [
      { label: "Not now", onClick: () => toast.close(id) },
      {
        label: "Donate",
        onClick: () => {
          toast.close(id);
          openDonate();
        },
      },
    ],
    { detail: "It's free, kept going by donations.", heart: true },
  );
  return true;
};

let stopWatch: (() => void) | null = null;

// Counts the title once it has played WATCHED_MS, and asks when it's due (or still owed).
export const watchForDonation = (video: HTMLVideoElement, context: ViewingContext) => {
  stopDonationWatch();
  let played = 0;
  let counted = false;
  const timer = setInterval(() => {
    if (video.paused) return;
    played += CHECK_MS;
    if (played < WATCHED_MS) return;
    void load().then((state) => {
      // Another title's watch took over while this read was pending.
      if (stopWatch !== stop) return;
      const key = titleKey(context);
      let next = state;
      if (!counted && state.last !== key) {
        const watched = state.watched + 1;
        next = { watched, last: key, owed: state.owed || watched % TITLES_PER_ASK === 0 };
      }
      counted = true;
      if (next.owed && ask()) next = { ...next, owed: false };
      if (next !== state) save(next);
      // Counted and nothing owed: this title is done.
      if (!next.owed) stopDonationWatch();
    });
  }, CHECK_MS);
  const stop = () => clearInterval(timer);
  stopWatch = stop;
};

export const stopDonationWatch = () => {
  stopWatch?.();
  stopWatch = null;
};
