import { Result, ResultAsync } from "neverthrow";
import { storage, type StorageItemKey } from "@wxt-dev/storage";
import type { RuntimeMessage, TabMessage } from "./messaging";

// The I/O that can fail and that several parts of the extension share, wrapped once: each returns a
// Result whose error is what was thrown. A wrapper with one caller lives beside that caller.

export const request = ResultAsync.fromThrowable((...args: Parameters<typeof fetch>) => fetch(...args));
export const readJson = <T>(response: Response) => ResultAsync.fromThrowable(() => response.json() as Promise<T>)();

export const sendMessage = ResultAsync.fromThrowable((message: RuntimeMessage): Promise<unknown> => browser.runtime.sendMessage(message));
export const sendTabMessage = ResultAsync.fromThrowable((tabId: number, message: TabMessage): Promise<unknown> =>
  browser.tabs.sendMessage(tabId, message),
);

export const getItem = <T>(key: StorageItemKey) => ResultAsync.fromThrowable(() => storage.getItem<T>(key))();
export const setItem = <T>(key: StorageItemKey, value: T) => ResultAsync.fromThrowable(() => storage.setItem<T>(key, value))();
export const removeItem = ResultAsync.fromThrowable((key: StorageItemKey) => storage.removeItem(key));

export const parseJson = Result.fromThrowable((text: string): unknown => JSON.parse(text));

export const writeClipboard = ResultAsync.fromThrowable((text: string) => navigator.clipboard.writeText(text));
