import { expect, it } from "vitest";
import { forgetReporterId, getReporterId } from "../../src/api/reporter-id";

it("keeps one ID, and makes a new one once Delete my data removed and forgot it", async () => {
  const first = (await getReporterId())._unsafeUnwrap();
  expect((await getReporterId())._unsafeUnwrap()).toBe(first);
  await browser.storage.sync.clear();
  forgetReporterId();
  expect((await getReporterId())._unsafeUnwrap()).not.toBe(first);
});
