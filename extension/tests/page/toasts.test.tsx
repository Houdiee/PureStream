// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createPage, type Page } from "./page";

let page: Page;
afterEach(() => page?.close());

describe("a toast the viewer closed", () => {
  it("doesn't swallow the toast that takes its place: the start toast after a dismissed title warning", async () => {
    page = await createPage({ community: [{ start: 150, end: 165, severity: 3 }], readable: false });
    await page.wait(16_000);
    expect(page.text()).toContain("Couldn't read the title");
    await page.click("Close");
    await page.wait(500);
    expect(page.text()).not.toContain("Couldn't read the title");
    page.showTitle();
    await page.wait(2_000);
    expect(page.text()).toContain("Filtering");
  });
});

describe("a scene toast's bar", () => {
  it("drains on its own over what's left of the scene, is kept as it plays, and stands still while paused", async () => {
    page = await createPage({ community: [{ start: 150, end: 170, severity: 2 }] });
    page.setAction(2, { action: "Blur", mute: false });
    page.seek(148);
    page.play(4);
    expect(page.text()).toContain("Blurring a revealing scene");
    // Given as the scene began, over all of it.
    const bar = page.bar("revealing scene");
    expect(bar?.drainMs).toBeGreaterThan(19_500);
    expect(bar?.drainMs).toBeLessThanOrEqual(20_000);

    page.play(2);
    expect(page.bar("revealing scene")?.element).toBe(bar?.element);

    page.pause();
    page.play(1);
    expect(page.bar("revealing scene")?.drainMs).toBeNull();
    expect(page.bar("revealing scene")?.share).toBeCloseTo((170 - 154) / 20, 1);

    await page.resume();
    page.play(0.1);
    expect(page.bar("revealing scene")?.drainMs).toBeGreaterThan(15_500);
    expect(page.bar("revealing scene")?.drainMs).toBeLessThan(16_500);
  });
});
