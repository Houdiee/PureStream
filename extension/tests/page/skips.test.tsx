// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createPage, type Page } from "./page";

const QUESTION = "Did you skip a sexual scene?";
// How many times `text` shows: one toast counting up, never a second.
const shown = (text: string) => page.text().split(text).length - 1;

let page: Page;
afterEach(() => page?.close());

// The viewer's own jump forward (the site's keys or buttons), `by` seconds from where the video is.
const jump = (by: number) => page.seek(page.video.currentTime + by);

describe("the skip question", () => {
  it("asks at the first jump, counts up in the same toast as the jumps follow on, and 2 shares the stretch", async () => {
    page = await createPage();
    page.seek(300);
    page.play(2);
    jump(10);
    page.play(0.1);
    expect(page.text()).toMatch(/Did you skip a sexual scene\?\s*10 s/);
    page.play(1);
    jump(10);
    page.play(0.1);
    expect(page.text()).toMatch(/Did you skip a sexual scene\?\s*20 s/);
    expect(shown(QUESTION)).toBe(1);
    await page.key("2");
    expect(page.text()).not.toContain(QUESTION);
    await page.wait(1_500);
    const [upvote] = page.saved.at(-1)?.reports.upvotes ?? [];
    expect(upvote?.severity).toBe(2);
    // From 0.75 s before the first jump (at 302 s), for the viewer's reaction time.
    expect(upvote?.start).toBeCloseTo(301.25, 1);
    expect(upvote?.end).toBeCloseTo(323, 0);
    expect(page.text()).toMatch(/Shared: 20 s\s*, revealing/);
  });

  it.each([
    ["AZERTY's key for 2, unshifted", { code: "Digit2" }, "é"],
    ["AZERTY's key for 2, with Shift", { code: "Digit2", shift: true }, "2"],
    ["the number pad's 2", { code: "Numpad2" }, "2"],
  ])("takes %s as 2", async (_name, options, key) => {
    page = await createPage();
    page.seek(300);
    page.play(2);
    jump(10);
    page.play(0.1);
    await page.key(key, options);
    await page.wait(1_500);
    expect(page.saved.at(-1)?.reports.upvotes).toMatchObject([{ severity: 2 }]);
  });

  it("counts down when the viewer goes back into what they skipped, and shares only what they didn't watch", async () => {
    page = await createPage();
    page.seek(300);
    page.play(2);
    jump(30);
    page.play(0.1);
    jump(-10);
    page.play(0.1);
    expect(page.text()).toMatch(/Did you skip a sexual scene\?\s*20 s/);
    expect(shown(QUESTION)).toBe(1);
    await page.key("2");
    await page.wait(1_500);
    const [upvote] = page.saved.at(-1)?.reports.upvotes ?? [];
    expect(upvote?.start).toBeCloseTo(301.25, 1);
    expect(upvote?.end).toBeCloseTo(322, 0);
  });

  it("closes when the viewer goes back to before what they skipped, to watch it all", async () => {
    page = await createPage();
    page.seek(300);
    page.play(2);
    jump(10);
    page.play(0.1);
    jump(-15);
    page.play(0.1);
    expect(page.text()).not.toContain(QUESTION);
  });

  it("keeps the report as answered when the viewer goes back after answering", async () => {
    page = await createPage();
    page.seek(300);
    page.play(2);
    jump(10);
    page.play(0.1);
    await page.click("Explicit");
    await page.wait(1_500);
    jump(-5);
    page.play(0.1);
    await page.wait(1_500);
    expect(page.saved.at(-1)?.reports.upvotes).toMatchObject([{ severity: 3, end: expect.closeTo(312, 0) }]);
  });

  it("still takes 1, 2 or 3 after the report panel opened over it closes", async () => {
    page = await createPage();
    page.seek(300);
    page.play(2);
    jump(10);
    page.play(0.1);
    await page.key("r", { alt: true });
    await page.key("Escape");
    expect(page.text()).toContain(QUESTION);
    await page.key("3");
    await page.wait(1_500);
    expect(page.saved.at(-1)?.reports.upvotes).toMatchObject([{ severity: 3 }]);
  });

  it("extends the report already shared when the viewer jumps on after answering", async () => {
    page = await createPage();
    page.seek(300);
    page.play(2);
    jump(10);
    page.play(0.1);
    await page.click("Explicit");
    await page.wait(1_500);
    page.play(1);
    jump(10);
    page.play(0.1);
    await page.wait(1_500);
    // One report, the longer stretch, in place of the first.
    const upvotes = page.saved.at(-1)?.reports.upvotes ?? [];
    expect(upvotes).toMatchObject([{ severity: 3 }]);
    expect(upvotes[0]?.start).toBeCloseTo(301.25, 1);
    expect(upvotes[0]?.end).toBeCloseTo(323, 0);
    expect(page.text()).toMatch(/Shared: 20 s\s*, explicit/);
    expect(shown("Shared:")).toBe(1);
  });

  it("keeps extending the answered report with every jump that follows on", async () => {
    page = await createPage();
    page.seek(300);
    page.play(2);
    jump(10);
    page.play(0.1);
    await page.click("Explicit");
    await page.wait(1_500);
    for (let n = 0; n < 2; n++) {
      page.play(1);
      jump(10);
      page.play(0.1);
      await page.wait(1_500);
    }
    const upvotes = page.saved.at(-1)?.reports.upvotes ?? [];
    expect(upvotes).toHaveLength(1);
    expect(upvotes[0]?.end).toBeCloseTo(334, 0);
    expect(page.text()).toMatch(/Shared: 30 s\s*, explicit/);
  });

  it("starts its countdown over with each jump that follows on", async () => {
    page = await createPage();
    page.seek(300);
    page.play(2);
    jump(10);
    page.play(3);
    jump(10);
    page.play(3);
    jump(10);
    // 10 s after the first jump, past its own 8 s, and 4 after the last: still asking.
    page.play(4);
    expect(page.text()).toMatch(/Did you skip a sexual scene\?\s*30 s/);
  });

  it.each([
    ["No", async () => page.click("No")],
    ["no answer", async () => page.play(9)],
  ])("shares nothing on %s", async (_name, answer) => {
    page = await createPage();
    page.seek(300);
    page.play(1);
    jump(10);
    page.play(3.5);
    expect(page.text()).toContain(QUESTION);
    await answer();
    await page.wait(1_500);
    expect(page.text()).not.toContain(QUESTION);
    expect(page.saved).toEqual([]);
    expect(page.text()).not.toContain("Thanks");
  });

  it.each([
    ["a jump of more than 30 s, which is skimming", () => jump(40)],
    ["a jump back", () => jump(-10)],
    ["a jump of under 5 s, a nudge", () => jump(4)],
  ])("doesn't ask after %s", async (_name, act) => {
    page = await createPage();
    page.seek(300);
    page.play(1);
    act();
    page.play(4);
    expect(page.text()).not.toContain(QUESTION);
  });

  it("doesn't ask about PureStream's own skip, nor a jump over a scene it knows", async () => {
    page = await createPage({ community: [{ start: 150, end: 165, severity: 3 }] });
    page.seek(146);
    page.play(8);
    expect(page.video.currentTime).toBeGreaterThan(165);
    expect(page.text()).not.toContain(QUESTION);
    page.setAction(3, { action: "Nothing", mute: false });
    page.seek(140);
    page.play(1);
    jump(15);
    page.play(4);
    expect(page.text()).not.toContain(QUESTION);
  });

  it("doesn't ask about jumps made while reporting, even once the report panel closes", async () => {
    page = await createPage();
    page.seek(300);
    page.play(1);
    await page.key("r", { alt: true });
    jump(10);
    page.play(1);
    jump(10);
    page.play(0.5);
    await page.key("Escape");
    page.play(5);
    expect(page.text()).not.toContain(QUESTION);
  });

  it("follows its own switch, not the one for the question after a scene", async () => {
    page = await createPage();
    page.setSkipPrompts(false);
    page.seek(300);
    page.play(1);
    jump(10);
    page.play(4);
    expect(page.text()).not.toContain(QUESTION);
    page.setSkipPrompts(true);
    // Far from the first skip, so the two can't join.
    page.seek(600);
    page.play(1);
    jump(10);
    page.play(1);
    page.setPrompts(false);
    expect(page.text()).toContain(QUESTION);
    page.setSkipPrompts(false);
    expect(page.text()).not.toContain(QUESTION);
  });

  it("doesn't ask about a jump during an ad", async () => {
    page = await createPage();
    page.seek(600);
    page.ad(true);
    page.play(1);
    jump(10);
    page.play(4);
    expect(page.text()).not.toContain(QUESTION);
  });
});
