import { describe, expect, it, vi } from "vitest";
import { showError } from "../src/error";
import { toast } from "../src/toast";

vi.mock("../src/toast", () => ({ toast: { error: vi.fn(() => "toast") } }));

// Whether the error toast offers Retry.
const offersRetry = (status: number, dailyLimit = false) => {
  showError({ tag: "FetchError::BadResponse", status, message: "" }, () => {}, { dailyLimit });
  return vi.mocked(toast.error).mock.lastCall?.[1]?.action !== undefined;
};

describe("an error toast's Retry", () => {
  it("is offered for a server error, and for too many requests at once", () => {
    expect(offersRetry(503)).toBe(true);
    expect(offersRetry(429)).toBe(true);
  });

  it("isn't offered for a refusal, nor for a save's daily limit, which a retry can't lift", () => {
    expect(offersRetry(400)).toBe(false);
    expect(offersRetry(429, true)).toBe(false);
  });
});
