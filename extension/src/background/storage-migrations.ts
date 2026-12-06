import { okAsync, type ResultAsync } from "neverthrow";
import { getItem, setItem } from "../io";

// Changes to what this browser stores, run when the extension updates; the first release's format is version 1. What a
// step must do: docs/extension.md, Storage and updates.
export type StorageStep = () => ResultAsync<unknown, unknown>;
export const STORAGE_STEPS: StorageStep[] = [];

const VERSION_KEY = "local:storageVersion";

// A fresh install stores nothing old, so it's recorded as the latest format. An update runs every step past the
// recorded version, in order, recording after each, so an interrupted update resumes where it stopped. No
// recorded version means the first release's format.
export const migrateStorage = (reason: "install" | "update", steps = STORAGE_STEPS): ResultAsync<number, unknown> => {
  const latest = steps.length + 1;
  const from = (version: number): ResultAsync<number, unknown> =>
    version >= latest
      ? okAsync(version)
      : steps[version - 1]!()
          .andThen(() => setItem(VERSION_KEY, version + 1))
          .andThen(() => from(version + 1));
  return reason === "install"
    ? setItem(VERSION_KEY, latest).map(() => latest)
    : getItem<number>(VERSION_KEY).andThen((stored) => from(stored ?? 1));
};
