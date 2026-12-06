// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createPage, type Page } from "./page";

// Someone else's explicit scene, from 150 s to 165 s.
const scene = { start: 150, end: 165, severity: 3 as const };

let page: Page;
afterEach(() => page?.close());

describe("what a scene's action does, with its toast", () => {
  it("skips it, says so, and lets it play on Watch it", async () => {
    page = await createPage({ community: [scene] });
    page.seek(148);
    page.play(2.5);
    expect(page.video.currentTime).toBeGreaterThan(165);
    expect(page.text()).toContain("Skipped an explicit scene");
    expect(page.has("Watch it") && page.has("Adjust")).toBe(true);
    await page.click("Watch it");
    page.play(0.5);
    expect(page.video.currentTime).toBeGreaterThanOrEqual(150);
    expect(page.video.currentTime).toBeLessThan(152);
  });

  it("drops a skip still landing when the viewer seeks elsewhere, with no false 'Couldn't skip'", async () => {
    page = await createPage({ community: [scene], skipsLand: false });
    page.seek(148);
    page.play(2.5);
    expect(page.video.style.filter).toBe("brightness(0)");
    page.seek(300);
    page.play(0.5);
    expect(page.video.style.filter).toBe("");
    await page.wait(6_000);
    expect(page.text()).not.toContain("Couldn't skip");
  });

  it("blurs it, and blacks it out at once when the setting changes mid-scene, then clears", async () => {
    page = await createPage({ community: [scene] });
    page.setAction(3, { action: "Blur", mute: false });
    page.seek(148);
    page.play(4);
    expect(page.video.style.filter).toBe("blur(3.5vh)");
    expect(page.text()).toContain("Blurring an explicit scene");
    page.setAction(3, { action: "Blackout", mute: false });
    expect(page.video.style.filter).toBe("brightness(0)");
    expect(page.text()).toContain("Blacking out an explicit scene");
    page.play(14);
    expect(page.video.style.filter).toBe("");
  });

  it("mutes it only while it plays, and never unmutes what the viewer muted", async () => {
    page = await createPage({ community: [scene] });
    page.setAction(3, { action: "Nothing", mute: true });
    page.seek(148);
    page.play(1);
    expect(page.video.muted).toBe(false);
    page.play(5);
    expect(page.video.muted).toBe(true);
    page.play(12);
    expect(page.video.muted).toBe(false);
    page.seek(145);
    page.video.muted = true;
    page.play(22);
    expect(page.video.muted).toBe(true);
  });

  it("puts the volume back after a muted scene on a player that zeroes it when muted (live: Apple TV)", async () => {
    page = await createPage({ community: [scene] });
    let muted = false;
    Object.defineProperty(page.video, "muted", {
      get: () => muted,
      set: (on: boolean) => void ((muted = on), on && (page.video.volume = 0)),
    });
    page.video.volume = 0.6;
    page.setAction(3, { action: "Nothing", mute: true });
    page.seek(148);
    page.play(5);
    expect(page.video.volume).toBe(0);
    page.play(14);
    expect(page.video.muted).toBe(false);
    expect(page.video.volume).toBe(0.6);
  });

  it("filters nothing through an ad, with its toast, and picks up after it", async () => {
    page = await createPage({ community: [scene] });
    page.setAction(3, { action: "Blur", mute: false });
    page.seek(152);
    page.ad(true);
    page.play(1);
    expect(page.video.style.filter).toBe("");
    expect(page.text()).toContain("Ad playing");
    page.ad(false);
    page.play(1);
    expect(page.video.style.filter).toBe("blur(3.5vh)");
    expect(page.text()).not.toContain("Ad playing");
  });
});
