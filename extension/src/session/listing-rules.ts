import { err, type Result } from "neverthrow";
import { PlatformErr, type PlatformError } from "../platforms/platform";
import type { Listing } from "../model";
import type { SessionState } from "./session";

// The pure rules for what a listing read means for the session; controller.ts acts on them.

// How long what's playing may stay unreadable before the viewer is told.
const LISTING_WARNING_MS = 15000;

export const listingOf = (state: SessionState) => ("listing" in state ? state.listing : undefined);

// The same thing playing; an episode title that comes and goes doesn't make a different episode.
export const sameListing = (a: Listing, b: Listing) =>
  a.kind === b.kind &&
  a.title === b.title &&
  (a.kind === "movie" || (b.kind === "show" && a.season === b.season && a.episode === b.episode));

// Once a video has read as a show, a movie read is a misread, never a movie: a selector that breaks
// only sometimes can't file a show as a movie.
export const reconcile = (read: Result<Listing, PlatformError>, showSeen: boolean) => {
  const seen = showSeen || (read.isOk() && read.value.kind === "show");
  return { read: read.isOk() && read.value.kind === "movie" && seen ? err(PlatformErr.KindConflict()) : read, showSeen: seen };
};

// On a new video, an overlay that unmounts can still show the previous video's listing (live: Prime
// Video showed the previous episode for 2 s after a switch). That read waits until the title has gone
// once, then counts afresh; any other listing counts at once.
export const carriedOver = (read: Result<Listing, PlatformError>, carried: Listing | undefined): Listing | undefined => {
  if (!carried) return undefined;
  if (read.isErr()) return read.error.tag === "PlatformError::TitleNotFound" ? undefined : carried;
  return sameListing(carried, read.value) ? carried : undefined;
};

type ListingStep =
  // Unreadable, or still the previous video's listing: keep whatever is going on.
  | { kind: "wait" }
  // Unreadable for too long before anything was filtered: tell the viewer.
  | { kind: "warn"; error: PlatformError }
  // The same listing: keep its session, whatever phase it's in (a failed fetch waits for Retry).
  | { kind: "keep" }
  // A listing to load: the first one, or the player moved on to another under the same video. Paused
  // too: Alt+R and the scene manager work before playing (live: holding off left them dead).
  | { kind: "activate"; listing: Listing; from: Listing | undefined };

export const nextStep = (
  read: Result<Listing, PlatformError>,
  state: SessionState,
  waitedMs: number,
  carried: Listing | undefined,
): ListingStep => {
  if (read.isErr()) {
    // Only a lost video or a different listing ends a session.
    if (state.phase !== "awaitingListing") return { kind: "wait" };
    return waitedMs > LISTING_WARNING_MS ? { kind: "warn", error: read.error } : { kind: "wait" };
  }
  if (carried && sameListing(carried, read.value)) return { kind: "wait" };
  // Off for this video (after an ad, a read can't be trusted to mean a new episode): only a new video
  // starts again.
  if (state.phase === "off") return { kind: "keep" };
  const current = listingOf(state);
  if (current && sameListing(current, read.value)) return { kind: "keep" };
  return { kind: "activate", listing: read.value, from: current };
};
