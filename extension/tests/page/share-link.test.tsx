// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { createPage, type Page } from "./page";
import { decodeShare, encodeShare, type Share } from "../../src/share/link";
import type { Range, Severity } from "../../src/model";

let page: Page;
// "Just me" scenes are kept in the (fake) browser's storage, which would carry into the next test.
afterEach(() => {
  page?.close();
  fakeBrowser.reset();
});

// The clipboard, at its edge: jsdom has none.
const copied: string[] = [];
Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void copied.push(text) }, configurable: true });

// Making or reading a link (de)compresses it off the main thread, so real time has to pass, not the page's fake
// time: until the paste box shows what it read (slower when the whole suite runs at once).
const settle = async () => {
  for (let tries = 0; tries < 500 && !/Use these scenes|Use anyway|damaged|no scenes/.test(page.text()); tries++)
    await act(() => new Promise((resolve) => setImmediate(resolve)));
};
const untilCopied = async () => {
  for (let tries = 0; copied.length === 0 && tries < 200; tries++) await act(() => new Promise((resolve) => setImmediate(resolve)));
};

const r = (start: number, end: number, severity: Severity): Range => ({ start, end, severity });
const scenes = [r(400, 420, 3), r(700, 712, 1)];
// A link for the simulated page's episode (Show S1 E2 on Crunchyroll), or for another.
const linkFor = async (context: Share["context"]) => (await encodeShare({ context, scenes }))._unsafeUnwrap();
const thisEpisode: Share["context"] = { platform: "crunchyroll", kind: "show", title: "Show", season: 1, episode: 2 };

// Opens the scene manager's paste field and pastes a link.
const pasteLink = async (link: string) => {
  await page.key("m", { alt: true });
  await page.click("Add from link");
  await page.paste("Share link", link);
  await settle();
};

describe("sharing a title's scenes", () => {
  it("copies a link holding the title and every scene filtered here, everyone's and the viewer's, and ticks for a moment", async () => {
    page = await createPage({ community: [{ start: 900, end: 930, severity: 3 }] });
    // One scene Just me, one for everyone.
    page.seek(300);
    await page.key("r", { alt: true });
    page.play(3);
    await page.key("r", { alt: true });
    await page.click("Just me");
    await page.key("1");
    page.seek(600);
    await page.key("r", { alt: true });
    page.play(5);
    await page.key("r", { alt: true });
    await page.key("2");

    await page.key("m", { alt: true });
    copied.length = 0;
    await page.click("Copy share link");
    await untilCopied();
    await page.wait(0);
    expect(page.has("Link copied")).toBe(true);
    await page.wait(1_500);
    expect(page.has("Copy share link")).toBe(true);

    const share = (await decodeShare(new URL(copied[0] ?? "").hash))._unsafeUnwrap();
    expect(share.context).toMatchObject({ kind: "show", title: "Show", season: 1, episode: 2 });
    expect(share.scenes.map((u) => [Math.round(u.start), Math.round(u.end), u.severity])).toEqual([
      [300, 303, 1],
      [600, 605, 2],
      [900, 930, 3],
    ]);
  });

  it("has nothing to share with no scenes here, and copies nothing", async () => {
    page = await createPage();
    await page.key("m", { alt: true });
    copied.length = 0;
    await page.click("No scenes to share yet");
    await page.wait(100);
    expect(copied).toEqual([]);
    expect(page.has("Link copied")).toBe(false);
  });
});

describe("adding a share link while watching", () => {
  it("shows what a link for this episode holds, and using it makes it the viewer's Just me set at once, in place of everyone's", async () => {
    page = await createPage({ community: [{ start: 900, end: 930, severity: 3 }] });
    // A Just me scene of the viewer's own, which the link replaces.
    page.seek(200);
    await page.key("r", { alt: true });
    page.play(4);
    await page.key("r", { alt: true });
    await page.click("Just me");
    await page.key("2");
    // Saved with the playhead at its end, the scene is skipped by a hair; the simulated video never reports
    // that seek landed, so filtering waits out its timeout first.
    await page.wait(5_000);

    await pasteLink(await linkFor(thisEpisode));
    expect(page.text()).toMatch(/2 scenes\s*1 explicit\s*1 suggestive/);
    expect(page.text()).not.toContain("This link is for");
    expect(page.has("Copy share link")).toBe(false);
    await page.click("Use these scenes");
    expect(page.text()).toMatch(/Explicit Just me 6:40–7:00 .*Suggestive Just me 11:40–11:52/);
    expect(page.text()).not.toContain("3:20");
    expect(page.text()).not.toContain("15:00");
    expect(page.text()).toContain("Scenes from a shared link");
    expect(page.text()).toContain("Using the scenes from the link");
    expect(page.has("Copy share link")).toBe(true);

    // And it filters: the explicit scene is skipped by the defaults.
    await page.key("Escape");
    page.seek(399);
    page.play(2);
    expect(page.video.currentTime).toBeGreaterThan(419);
  });

  it("says so when the link is for another episode, and uses it only on Use anyway", async () => {
    page = await createPage();
    await pasteLink(await linkFor({ ...thisEpisode, platform: "netflix", episode: 5 }));
    expect(page.text()).toContain("This link is for Show S1 E5 on Netflix");
    expect(page.has("Use these scenes")).toBe(false);
    await page.click("Use anyway");
    expect(page.text()).toMatch(/Explicit Just me 6:40–7:00/);
  });

  it("says a broken link is broken, keeps the field for another, and offers nothing to use", async () => {
    page = await createPage();
    await pasteLink((await linkFor(thisEpisode)).slice(0, -20));
    expect(page.text()).toContain("This share link is incomplete or damaged");
    expect(pasteField()).toBeTruthy();
    expect(page.has("Use these scenes")).toBe(false);
  });

  it("adds nothing from a link with no scenes in it, which would only turn every scene off", async () => {
    page = await createPage();
    await pasteLink((await encodeShare({ context: thisEpisode, scenes: [] }))._unsafeUnwrap());
    expect(page.text()).toContain("This link has no scenes in it");
    expect(page.has("Use these scenes")).toBe(false);
  });

  it("removed, puts back everyone's scenes and the viewer's own, with Undo", async () => {
    page = await createPage({ community: [{ start: 900, end: 930, severity: 3 }] });
    await pasteLink(await linkFor(thisEpisode));
    await page.click("Use these scenes");
    await page.click("Remove");
    expect(page.text()).toContain("Shared scenes removed");
    expect(page.text()).toContain("15:00");
    expect(page.text()).not.toContain("6:40");
    expect(page.text()).not.toContain("Scenes from a shared link");
    await page.click("Undo");
    expect(page.text()).toContain("6:40");
    expect(page.text()).not.toContain("15:00");
  });

  it("Esc closes the paste field first, then the scene manager", async () => {
    page = await createPage();
    await pasteLink("");
    expect(pasteField()).toBeTruthy();
    await page.key("Escape");
    expect(pasteField()).toBeFalsy();
    expect(page.has("Add from link")).toBe(true);
    await page.key("Escape");
    expect(page.has("Add from link")).toBe(false);
  });
});

const pasteField = () => document.querySelector("purestream-ui")?.shadowRoot?.querySelector('input[aria-label="Share link"]');
