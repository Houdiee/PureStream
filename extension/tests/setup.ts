import { beforeEach, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

// A fresh fake browser for every test, so storage never carries from one into the next. It has no manifest; the API
// client sends its version.
const fakeManifest = () => {
  fakeBrowser.runtime.getManifest = () => ({ manifest_version: 3, name: "PureStream", version: "1.0.0" });
};
fakeManifest();
beforeEach(() => {
  fakeBrowser.reset();
  fakeManifest();
});

// Logs go nowhere in tests: the real logger persists them through the background.
vi.mock("../src/logger", () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
