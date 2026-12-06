import { describe, expect, it } from "vitest";
import { err, ok } from "neverthrow";
import { PlatformErr } from "../../src/platforms/platform";
import { carriedOver, nextStep, reconcile, sameListing } from "../../src/session/listing-rules";
import type { SessionState } from "../../src/session/session";
import type { Listing } from "../../src/model";
import type { SceneStore } from "../../src/scenes/scene-store";

const show = (episode: number, episodeTitle?: string): Listing => ({ kind: "show", title: "Invincible", season: 4, episode, episodeTitle });
const movie: Listing = { kind: "movie", title: "Invincible" };
const active = (listing: Listing): SessionState => ({ phase: "active", listing, scenes: {} as SceneStore });
const awaiting: SessionState = { phase: "awaitingListing" };
const unreadable = err(PlatformErr.TitleNotFound());

describe("reconcile: within one video, a show read beats a movie read", () => {
  it("takes a movie read before any show read as a movie", () => {
    expect(reconcile(ok(movie), false).read._unsafeUnwrap()).toEqual(movie);
  });

  it("remembers a show, and reads a later movie read as a conflict", () => {
    const first = reconcile(ok(show(1)), false);
    expect(first.showSeen).toBe(true);
    expect(reconcile(ok(movie), first.showSeen).read._unsafeUnwrapErr().tag).toBe("PlatformError::KindConflict");
  });

  it("keeps an unreadable read as it is, and what was seen", () => {
    expect(reconcile(unreadable, true)).toEqual({ read: unreadable, showSeen: true });
  });
});

describe("sameListing", () => {
  it("ignores an episode title that comes and goes", () => {
    expect(sameListing(show(1, "Pilot"), show(1))).toBe(true);
  });

  it("tells episodes, and a show from a movie, apart", () => {
    expect(sameListing(show(1), show(2))).toBe(false);
    expect(sameListing(show(1), movie)).toBe(false);
  });
});

describe("nextStep", () => {
  it("after an ad, keeps filtering off for the rest of the video, whatever it reads", () => {
    const ads: SessionState = { phase: "off", listing: show(1), reason: "ads" };
    expect(nextStep(ok(show(1)), ads, 0, undefined)).toEqual({ kind: "keep" });
    expect(nextStep(ok(show(2)), ads, 0, undefined)).toEqual({ kind: "keep" });
    expect(nextStep(unreadable, ads, 60000, undefined)).toEqual({ kind: "wait" });
  });

  it("keeps a running session while the listing can't be read", () => {
    expect(nextStep(unreadable, active(show(1)), 60_000, undefined)).toEqual({ kind: "wait" });
  });

  it("warns only after 15 s of waiting for the first listing", () => {
    expect(nextStep(unreadable, awaiting, 15_000, undefined)).toEqual({ kind: "wait" });
    expect(nextStep(unreadable, awaiting, 15_001, undefined)).toEqual({ kind: "warn", error: PlatformErr.TitleNotFound() });
  });

  it("keeps the session for the same listing, in any phase", () => {
    expect(nextStep(ok(show(1, "Pilot")), active(show(1)), 0, undefined)).toEqual({ kind: "keep" });
    expect(nextStep(ok(show(1)), { phase: "failed", listing: show(1) }, 0, undefined)).toEqual({ kind: "keep" });
  });

  it("loads the first listing, and reloads when the player moves to another episode", () => {
    expect(nextStep(ok(show(1)), awaiting, 0, undefined)).toEqual({ kind: "activate", listing: show(1), from: undefined });
    expect(nextStep(ok(show(2)), active(show(1)), 0, undefined)).toEqual({ kind: "activate", listing: show(2), from: show(1) });
  });
});

describe("a new video still showing the previous one's listing (live: Prime Video, 2 s after a switch)", () => {
  it("waits on that listing, and takes any other at once", () => {
    expect(nextStep(ok(show(1)), awaiting, 0, show(1))).toEqual({ kind: "wait" });
    expect(nextStep(ok(show(4)), awaiting, 0, show(1))).toEqual({ kind: "activate", listing: show(4), from: undefined });
  });

  it("stops waiting once the title has gone, or another listing shows", () => {
    expect(carriedOver(ok(show(1)), show(1))).toEqual(show(1));
    expect(carriedOver(unreadable, show(1))).toBeUndefined();
    expect(carriedOver(ok(show(4)), show(1))).toBeUndefined();
    expect(carriedOver(err(PlatformErr.KindUnknown()), show(1))).toEqual(show(1));
  });
});
