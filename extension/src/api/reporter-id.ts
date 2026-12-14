import { okAsync, ResultAsync } from "neverthrow";
import { getItem, setItem } from "../io";

// Anonymous reporter identity, no account needed; sync storage carries it to the viewer's other
// devices. A secret: never display it.
const REPORTER_ID_KEY = "sync:reporterId";

const load = () =>
  getItem<string>(REPORTER_ID_KEY).andThen((existing) => {
    if (existing) return okAsync(existing);
    const id = crypto.randomUUID();
    return setItem(REPORTER_ID_KEY, id).map(() => id);
  });

// One lookup at a time, so two first requests can't create two IDs; a failure isn't kept.
let pending: ResultAsync<string, unknown> | null = null;

export const getReporterId = (): ResultAsync<string, unknown> => (pending ??= load().orTee(() => (pending = null)));

// After "Delete my data" removed it from storage.
export const forgetReporterId = () => {
  pending = null;
};
