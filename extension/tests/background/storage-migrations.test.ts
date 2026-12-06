import { errAsync, okAsync } from "neverthrow";
import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { storage } from "@wxt-dev/storage";
import { migrateStorage, type StorageStep } from "../../src/background/storage-migrations";

// Two steps (to version 2, then 3), each noting that it ran.
let ran: number[];
const steps: StorageStep[] = [() => okAsync(ran.push(2)), () => okAsync(ran.push(3))];
const recorded = () => storage.getItem<number>("local:storageVersion");

beforeEach(() => {
  fakeBrowser.reset();
  ran = [];
});

describe("bringing what's stored to this version's format", () => {
  it("records a fresh install as the latest, running nothing", async () => {
    expect((await migrateStorage("install", steps))._unsafeUnwrap()).toBe(3);
    expect(ran).toEqual([]);
    expect(await recorded()).toBe(3);
  });

  it("runs every step on an update from the first release's format (no version recorded), in order", async () => {
    expect((await migrateStorage("update", steps))._unsafeUnwrap()).toBe(3);
    expect(ran).toEqual([2, 3]);
    expect(await recorded()).toBe(3);
  });

  it("runs only the steps past the recorded version, and nothing once it's the latest", async () => {
    await storage.setItem("local:storageVersion", 2);
    await migrateStorage("update", steps);
    expect(ran).toEqual([3]);
    await migrateStorage("update", steps);
    expect(ran).toEqual([3]);
  });

  it("stops at a failing step, and resumes there on the next update", async () => {
    let fail = true;
    const flaky: StorageStep[] = [steps[0]!, () => (fail ? errAsync("no") : steps[1]!())];
    expect((await migrateStorage("update", flaky)).isErr()).toBe(true);
    expect(await recorded()).toBe(2);
    fail = false;
    expect((await migrateStorage("update", flaky))._unsafeUnwrap()).toBe(3);
    expect(ran).toEqual([2, 3]);
  });
});
