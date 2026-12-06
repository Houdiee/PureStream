import { stopFiltering } from "../playback/filtering";
import { stopDonationWatch } from "./donation";
import { STATUS_CHANGED } from "../messaging";
import { toast } from "../toast";
import type { SceneStore } from "../scenes/scene-store";
import { episodeLabel, type Listing } from "../model";
import { closePanel } from "../ui/overlay/panels";
import { sendMessage } from "../io";
import { listingOf } from "./listing-rules";

// What the session is doing; each phase carries exactly what it has. Replaced, never changed in place.
export type SessionState =
  | { phase: "idle" } // no video (or its UI is still mounting)
  | { phase: "awaitingListing" } // a video, but what's playing can't be read yet
  | { phase: "fetching"; listing: Listing } // loading its segments
  | { phase: "failed"; listing: Listing } // the fetch failed: Retry, or a different listing
  | { phase: "active"; listing: Listing; scenes: SceneStore } // filtering
  | { phase: "off"; listing: Listing; reason: OffReason }; // nothing is filtered until the next video

// What the popup shows for the tab.
export type SessionStatus =
  | { kind: "noVideo" }
  | { kind: "waiting"; title?: string }
  | { kind: "active"; title: string }
  | { kind: "off"; title: string; reason: OffReason };

// Why filtering is off for a video: an ad on a site without a content clock, a clock that can't be
// read, a site whose ads can't be seen with a video that may have them, or ads the site's selector
// missed.
export type OffReason = "ads" | "clock" | "adsUnseen" | "adsMissed";

export type Session = {
  state: SessionState;
  generation: number;
  isStale: (attempt: number) => boolean;
  // The scene store, while filtering.
  activeScenes: () => SceneStore | undefined;
  getStatus: () => SessionStatus;
  set: (state: SessionState) => void;
  // Stops filtering and moves to `next` (idle unless given); returns the new generation. Closes every
  // toast but `keepToast`, which what comes next replaces.
  teardown: (next?: SessionState, keepToast?: string | null) => number;
};

// What was read, as the popup shows it: "Invincible · S4 E1", "Crazy Rich Asians".
export const describeListing = (listing: Listing) => {
  const episode = episodeLabel(listing);
  return episode ? `${listing.title} · ${episode}` : listing.title;
};

const statusOf = (state: SessionState): SessionStatus => {
  if (state.phase === "idle") return { kind: "noVideo" };
  if (state.phase === "active") return { kind: "active", title: describeListing(state.listing) };
  if (state.phase === "off") return { kind: "off", title: describeListing(state.listing), reason: state.reason };
  const listing = listingOf(state);
  return { kind: "waiting", title: listing && describeListing(listing) };
};

export const createSession = (): Session => {
  const notify = () => void sendMessage({ type: STATUS_CHANGED, status: session.getStatus() });

  const session: Session = {
    state: { phase: "idle" },
    generation: 0,

    isStale: (attempt) => attempt !== session.generation,

    activeScenes: () => (session.state.phase === "active" ? session.state.scenes : undefined),

    getStatus: () => statusOf(session.state),

    set: (state) => {
      session.state = state;
      notify();
    },

    teardown: (next = { phase: "idle" }, keepToast: string | null = null) => {
      session.generation++;
      session.activeScenes()?.flush();
      // An open panel is bound to the old scene store.
      closePanel();
      stopFiltering();
      stopDonationWatch();
      toast.closeAllBut(keepToast);
      session.set(next);
      return session.generation;
    },
  };
  return session;
};
