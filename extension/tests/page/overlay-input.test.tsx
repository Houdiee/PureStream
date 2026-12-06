// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPage, type Page } from "./page";

let page: Page;
afterEach(() => page?.close());

describe("the scene manager's keys", () => {
  it("Alt+M opens and closes it", async () => {
    page = await createPage({ community: [{ start: 150, end: 165, severity: 3 }] });
    await page.key("m", { alt: true });
    expect(page.text()).toContain("Scenes");
    await page.key("m", { alt: true });
    expect(page.text()).not.toContain("Scenes");
  });

  it("Esc closes it, and the site never sees the key (live: Prime Video closed its player on it)", async () => {
    page = await createPage();
    const site = vi.fn();
    document.addEventListener("keydown", site);
    await page.key("m", { alt: true });
    expect(page.text()).toContain("Scenes");
    await page.key("Escape");
    document.removeEventListener("keydown", site);
    expect(page.text()).not.toContain("Scenes");
    expect(site.mock.calls.map(([e]) => (e as KeyboardEvent).key)).not.toContain("Escape");
  });
});

describe("a site that stops every click on its way down (Netflix, while its pause ad shows)", () => {
  it("still lets the viewer use the overlay, and keeps the click from the site", async () => {
    page = await createPage();
    await page.key("m", { alt: true });
    let siteSaw = 0;
    const stopper = (e: Event) => {
      siteSaw++;
      e.stopPropagation();
    };
    window.addEventListener("click", stopper, true);
    await page.click("Add from link");
    window.removeEventListener("click", stopper, true);
    expect(shown('input[aria-label="Share link"]')).toBeTruthy();
    expect(siteSaw).toBe(0);
  });
});

// Whether the overlay holds an element matching `selector`.
const shown = (selector: string) => !!document.querySelector("purestream-ui")?.shadowRoot?.querySelector(selector);
