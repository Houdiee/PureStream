import { describe, expect, it } from "vitest";
import { loadPersonalReports, savePersonalReports } from "../../src/scenes/personal-reports";
import type { ViewingContext } from "../../src/model";

const reports = { upvotes: [{ start: 10, end: 20, severity: 2 as const }], downvotes: [], off: [], overrides: [], link: null };

describe("a title's Just me set", () => {
  const movie: ViewingContext = { platform: "netflix", kind: "movie", title: "Red Notice" };

  it("is found under the title however a site writes it", async () => {
    await savePersonalReports(movie, reports);
    expect(await loadPersonalReports({ ...movie, platform: "primevideo", title: "RED NOTICE!" })).toEqual(reports);
  });

  it("is kept from a share link even with every scene deleted, since it still turns everyone's off", async () => {
    const nothing = { upvotes: [], downvotes: [], off: [], overrides: [] };
    await savePersonalReports(movie, { ...nothing, link: { before: nothing } });
    expect((await loadPersonalReports(movie)).link).not.toBeNull();
  });
});
