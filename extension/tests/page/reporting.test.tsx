// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createPage, type Page } from "./page";

// Someone else's explicit scene, from 150 s to 165 s, skipped by the defaults.
const scene = { start: 150, end: 165, severity: 3 as const };

let page: Page;
afterEach(() => page?.close());

describe("a report's length", () => {
  it("never lets End go more than 10 minutes past Start", async () => {
    page = await createPage();
    page.seek(300);
    await page.key("r", { alt: true });
    page.seek(1100);
    await page.key("r", { alt: true });
    expect(page.shownTimes()).toEqual(["5:00", "15:00"]);
  });
});

describe("reporting a scene", () => {
  it("Alt+R marks the start, Alt+R the end while it plays on, and 1 saves it Just me, as the scene manager then shows", async () => {
    page = await createPage();
    page.seek(300.4);
    await page.key("r", { alt: true });
    expect(page.text()).toContain("Report a scene");
    expect(page.shownTimes()).toEqual(["5:00"]);
    page.play(3);
    await page.key("r", { alt: true });
    expect(page.shownTimes()).toEqual(["5:00", "5:03"]);
    expect(page.video.paused).toBe(false);
    await page.click("Just me");
    await page.key("1");
    expect(page.text()).not.toContain("Report a scene");
    // Nothing shared, once the save would have gone.
    await page.wait(1_500);
    expect(page.saved).toEqual([]);
    await page.key("m", { alt: true });
    expect(page.text()).toMatch(/Suggestive Just me 5:00–5:03/);
  });

  it("does nothing on Alt+R during an ad, which has no content time", async () => {
    page = await createPage();
    page.ad(true);
    page.play(0.5);
    await page.key("r", { alt: true });
    expect(page.text()).not.toContain("Report a scene");
  });

  it("filters nothing while the panel is open, and its + moves the video", async () => {
    page = await createPage({ community: [scene] });
    page.seek(140);
    await page.key("r", { alt: true });
    page.seek(148);
    page.play(6);
    expect(page.video.currentTime).toBeGreaterThan(153);
    expect(page.video.currentTime).toBeLessThan(155);
    await page.click("One second later");
    expect(page.video.currentTime).toBeCloseTo(141, 0);
  });

  it("the editor's − on a skipped scene's Start goes 3 s before it, and + on End to the new end", async () => {
    page = await createPage({ community: [scene] });
    await page.key("m", { alt: true });
    await page.click("Edit scene");
    await page.click("One second earlier");
    expect(page.video.currentTime).toBeCloseTo(146, 1);
    await page.click("One second later", 1);
    expect(page.video.currentTime).toBeCloseTo(166, 1);
  });
});
