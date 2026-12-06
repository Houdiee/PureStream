import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

// The real logger (tests/setup.ts silences it everywhere else).
vi.unmock("../src/logger");
const { createLogger, getLogsText, markBackgroundContext } = await import("../src/logger");

beforeEach(() => {
  fakeBrowser.reset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the logs", () => {
  it("are stored as text, which survives the JSON that messages and storage carry, error messages included", async () => {
    markBackgroundContext();
    const log = createLogger("test");
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    log.error("saving failed", { cause: new Error("network down") });
    log.info("a value JSON can't hold", cycle);
    const text = await getLogsText();
    const { debugLogs } = (await fakeBrowser.storage.local.get("debugLogs")) as { debugLogs: { args: unknown[] }[] };
    expect(debugLogs.flatMap((entry) => entry.args).every((arg) => typeof arg === "string")).toBe(true);
    expect(text).toContain("network down");
    expect(text).toContain("a value JSON can't hold");
  });

  it("start with the version that wrote them, as Copy logs gives them", async () => {
    markBackgroundContext();
    createLogger("test").info("hello");
    expect((await getLogsText()).split("\n")[0]).toBe("PureStream 1.0.0");
  });
});
