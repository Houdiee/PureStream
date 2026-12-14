// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { createPage, type Page } from "./page";

// Someone else's explicit scene, from 150 s to 165 s.
const scene = { start: 150, end: 165, severity: 3 as const };

let page: Page;
afterEach(() => page?.close());

// The background's message to every streaming tab as the viewer's data is deleted (background/delete-data.ts).
it("Delete my data: a change not saved yet is dropped, never sent under the new ID, and the scenes are fetched afresh", async () => {
  page = await createPage({ community: [scene] });
  page.setAction(3, { action: "Blur", mute: false });
  page.seek(148);
  page.play(18);
  // A save that failed stays pending, to go with the next change or as the session ends.
  page.savesFail(true);
  await page.click("No");
  await page.click("Nothing sexual");
  await page.wait(100);
  page.savesFail(false);
  const fetches = page.asked.length;
  await act(() => fakeBrowser.runtime.onMessage.trigger({ type: "FORGET_SCENES" }, {}, () => {}));
  await page.wait(2_000);
  expect(page.saved).toEqual([]);
  expect(page.asked.length).toBeGreaterThan(fetches);
});
