import { beforeEach, describe, expect, it, vi } from "vitest";
import { errAsync, okAsync } from "neverthrow";

const setItem = vi.hoisted(() => vi.fn());
const getItem = vi.hoisted(() => vi.fn());
vi.mock("../src/io", async (original) => ({ ...(await original<typeof import("../src/io")>()), setItem, getItem }));

const fresh = async () => {
  vi.resetModules();
  return import("../src/config");
};

beforeEach(() => {
  setItem.mockReset();
  getItem.mockReset();
});

describe("changing a setting", () => {
  it("goes back to what the tabs still use when it can't be saved, so the popup never shows a setting not in force", async () => {
    setItem.mockReturnValue(errAsync(new Error("quota")));
    const config = await fresh();
    config.updateConfig((prev) => ({ ...prev, severities: { ...prev.severities, 3: { action: "Nothing", mute: false } } }));
    expect(config.currentConfig().severities[3].action).toBe("Nothing");
    await vi.waitFor(() => expect(config.currentConfig().severities[3].action).toBe("Skip"));
  });
});

describe("what older versions stored", () => {
  it("keeps the skip question off for a viewer who turned off 1.0.0's one switch for both questions", async () => {
    getItem.mockReturnValue(okAsync({ promptsEnabled: false }));
    const config = await fresh();
    await config.loadLiveConfig();
    expect(config.currentConfig()).toMatchObject({ promptsEnabled: false, skipPromptsEnabled: false });
  });
});
