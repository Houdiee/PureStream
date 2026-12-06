// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createPage, type Page } from "./page";

// Someone else's explicit scene, from 150 s to 165 s.
const scene = { start: 150, end: 165, severity: 3 as const };

let page: Page;
afterEach(() => page?.close());

describe("the question after a scene the viewer saw", () => {
  it.each([
    ["Yes", ["Yes"], { upvotes: [scene], downvotes: [] }],
    ["No, then Nothing sexual", ["No", "Nothing sexual"], { upvotes: [], downvotes: [scene] }],
    // A real scene at another severity isn't voted out: it's reported at that one, against this one.
    ["No, then Revealing", ["No", "Revealing"], { upvotes: [{ ...scene, severity: 2 }], downvotes: [scene] }],
  ])("%s shares a vote on it, with thanks", async (_, clicks, reports) => {
    page = await createPage({ community: [scene] });
    page.setAction(3, { action: "Blur", mute: false });
    page.seek(148);
    page.play(18);
    expect(page.text()).toContain("Was that scene explicit");
    for (const label of clicks) await page.click(label);
    await page.wait(1_500);
    expect(page.saved).toMatchObject([{ reports }]);
    expect(page.text()).toContain("Thanks, your answer is shared");
  });

  it("Not sure shares nothing, and thanks for nothing", async () => {
    page = await createPage({ community: [scene] });
    page.setAction(3, { action: "Blur", mute: false });
    page.seek(148);
    page.play(18);
    await page.click("Not sure");
    await page.wait(1_500);
    expect(page.saved).toEqual([]);
    expect(page.text()).not.toContain("Thanks");
  });
});

describe("the editor's For Everyone or Just me", () => {
  const editStart = async () => {
    await page.key("m", { alt: true });
    await page.click("Edit scene");
    await page.click("One second earlier");
  };

  it("thanks the viewer for flagging a scene only once the flag is saved", async () => {
    page = await createPage({ community: [scene] });
    await page.key("m", { alt: true });
    await page.click("Edit scene");
    await page.click("Nothing sexual here? Flag it as wrong");
    page.savesFail(true);
    await page.click("Flag scene");
    await page.wait(1_500);
    expect(page.text()).not.toContain("Flagged as wrong");
    expect(page.text()).toContain("Couldn't save");
  });

  it("starts on Everyone, and a fix saved so is shared, with thanks, ending the edit", async () => {
    page = await createPage({ community: [scene] });
    await editStart();
    expect(page.pressed("Everyone")).toBe(true);
    await page.click("Save");
    await page.wait(1_500);
    expect(page.saved.at(-1)?.reports.upvotes).toMatchObject([{ start: 149, end: 165, severity: 3 }]);
    expect(page.text()).toContain("Thanks, your correction is shared");
    // The saved fix is a new row, so nothing is being edited any more: one Esc closes the scene manager.
    await page.key("Escape");
    expect(page.has("Edit scene")).toBe(false);
  });

  it("never sends a fix saved Just me, and opens it again on Just me", async () => {
    page = await createPage({ community: [scene] });
    await editStart();
    await page.click("Just me");
    await page.click("Save");
    await page.wait(1_500);
    expect(page.saved).toEqual([]);
    expect(page.text()).toContain("Just me 2:29–2:45");
    // Opened again, it stays the viewer's own unless they choose otherwise.
    await page.click("Edit scene");
    expect(page.pressed("Just me")).toBe(true);
  });
});
