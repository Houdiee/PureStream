// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createPage, type Page } from "./page";

// Someone else's explicit scene, from 150 s to 165 s.
const scene = { start: 150, end: 165, severity: 3 as const };

let page: Page;
afterEach(() => page?.close());

describe("the popup's off switch", () => {
  it("clears the filter at once when turned off, and filters again once turned back on, however soon", async () => {
    page = await createPage({ community: [scene] });
    page.setAction(3, { action: "Blur", mute: false });
    page.seek(148);
    page.play(4);
    page.setEnabled(false);
    page.play(0.1);
    expect(page.video.style.filter).toBe("");
    page.setEnabled(true);
    await page.wait(500);
    page.play(1);
    expect(page.video.style.filter).toBe("blur(3.5vh)");
  });
});
