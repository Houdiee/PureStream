// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createPage, type Page } from "./page";

// Someone else's explicit scene in episode 2, from 150 s to 165 s.
const scene = { start: 150, end: 165, severity: 3 as const };

let page: Page;
afterEach(() => page?.close());

describe("the next episode", () => {
  it("keeps a vote made just before it for the episode it was made in, and filters none of that episode's scenes", async () => {
    page = await createPage({ community: [scene] });
    page.setAction(3, { action: "Blur", mute: false });
    page.seek(148);
    page.play(18);
    await page.click("Yes");
    await page.next();
    await page.wait(1_500);
    expect(page.saved).toMatchObject([{ context: { episode: 2 }, reports: { upvotes: [scene] } }]);
    expect(page.asked).toMatchObject([{ episode: 2 }, { episode: 3 }]);
    page.seek(148);
    page.play(4);
    expect(page.video.style.filter).toBe("");
  });

  it("starts the same episode opened again at once", async () => {
    page = await createPage({ community: [scene], forceHover: true });
    page.closePlayer();
    await page.wait(2_000);
    page.reopen();
    await page.wait(2_000);
    page.knowLength();
    await page.wait(3_000);
    expect(page.asked).toMatchObject([{ episode: 2 }, { episode: 2 }]);
  });

  it("waits for its own title when it starts before its length is known and the page still shows the last one's", async () => {
    page = await createPage({ community: [scene], forceHover: true });
    page.nextUntitled();
    await page.wait(2_000);
    page.knowLength();
    await page.wait(3_000);
    // Never this episode's scenes for the next one.
    expect(page.asked).toMatchObject([{ episode: 2 }]);
    page.retitle();
    await page.wait(3_000);
    expect(page.asked).toMatchObject([{ episode: 2 }, { episode: 3 }]);
  });
});
