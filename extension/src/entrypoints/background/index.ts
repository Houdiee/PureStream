import { ResultAsync } from "neverthrow";
import { apiHandlers } from "../../api/listings";
import {
  DELETE_MY_DATA,
  LOG_ENTRIES,
  THEME_CHANGED,
  replying,
  toReply,
  type ApiArgs,
  type ApiMessage,
  type MainWorldMessage,
  type RuntimeMessage,
} from "../../messaging";
import { mainWorldScripts } from "../../platforms/main-world";
import { clearLogs, createLogger, markBackgroundContext, persistRelayedLogEntries } from "../../logger";
import { showThemeIcon, watchTheme } from "../../background/theme-icon";
import { deleteViewerData } from "../../background/delete-data";

const log = createLogger("background");

// The page's own world in one tab.
const runInPage = ResultAsync.fromThrowable((tabId: number, func: (...args: any[]) => unknown, args: unknown[]) =>
  browser.scripting.executeScript({ target: { tabId }, world: "MAIN", func, args }),
);

const isMainWorld = (msg: RuntimeMessage): msg is MainWorldMessage => Object.hasOwn(mainWorldScripts, msg.type);
const isApi = (msg: RuntimeMessage): msg is ApiMessage => Object.hasOwn(apiHandlers, msg.type);

// Each handler called with its own argument.
const handlers: { [K in keyof ApiArgs]: (arg: ApiArgs[K]) => ResultAsync<unknown, unknown> } = apiHandlers;
const callApi = <K extends keyof ApiArgs>(type: K, arg: ApiArgs[K]) => handlers[type](arg);

export default defineBackground(() => {
  markBackgroundContext();
  // Installed, updated or reloaded (in dev, every rebuild): only this build's logs are kept. Registered as the
  // background starts: Chrome delivers the event to no later listener.
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === "install" || reason === "update") void clearLogs();
  });
  if (!import.meta.env.FIREFOX) {
    // Registered so the browser starts the background as it starts, to open the theme page.
    browser.runtime.onStartup.addListener(() => {});
    void watchTheme();
  }
  browser.runtime.onMessage.addListener(
    replying((msg: RuntimeMessage, sender: Browser.runtime.MessageSender) => {
      if (isMainWorld(msg)) {
        const tabId = sender.tab?.id;
        if (tabId == null) {
          log.warn("MAIN-world message with no sender tab, dropping", { type: msg.type });
          return;
        }
        // A failure goes back as an error reply (toMainWorld).
        return toReply(
          runInPage(tabId, mainWorldScripts[msg.type], msg.args)
            .map((results) => results[0]?.result)
            .orTee((cause) => log.error("executeScript failed", { type: msg.type, tabId, cause })),
        );
      }
      if (msg.type === LOG_ENTRIES) return persistRelayedLogEntries(msg.arg);
      if (msg.type === THEME_CHANGED) return void showThemeIcon(msg.dark);
      if (msg.type === DELETE_MY_DATA) return toReply(deleteViewerData());
      if (isApi(msg)) return toReply(callApi(msg.type, msg.arg));
    }),
  );
});
