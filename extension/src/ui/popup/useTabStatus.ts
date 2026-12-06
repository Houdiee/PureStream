import { useEffect, useState } from "react";
import type { SessionStatus } from "../../session/session";
import { getPlatform } from "../../platforms";
import { GET_STATUS, STATUS_CHANGED, type RuntimeMessage } from "../../messaging";
import { ResultAsync } from "neverthrow";
import { sendTabMessage } from "../../io";

const queryTabs = ResultAsync.fromThrowable((query: Parameters<typeof browser.tabs.query>[0]) => browser.tabs.query(query));

// A failed GET_STATUS means no content script answered: it's still starting, or the tab predates an
// extension reload and needs refreshing ("unreachable"). Retries cover a slow start.
const STATUS_RETRIES = 8;
const STATUS_RETRY_DELAY_MS = 250;

export type TabStatus =
  { kind: "loading" } | { kind: "unsupported" } | { kind: "unreachable" } | { kind: "tab"; tabId: number; session: SessionStatus };

export const useTabStatus = () => {
  const [status, setStatus] = useState<TabStatus>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    let activeTabId: number | null = null;

    const load = async () => {
      const [tab] = await queryTabs({ active: true, currentWindow: true }).unwrapOr([]);
      if (cancelled) return;
      activeTabId = tab?.id ?? null;
      if (!tab?.id) {
        setStatus({ kind: "unsupported" });
        return;
      }
      const tabId = tab.id;
      const isSupportedDomain = tab.url ? getPlatform(tab.url).isOk() : false;

      for (let attempt = 0; attempt <= STATUS_RETRIES; attempt++) {
        const reply = await sendTabMessage(tabId, { type: GET_STATUS });
        if (cancelled) return;
        if (reply.isOk()) {
          setStatus({ kind: "tab", tabId, session: (reply.value as SessionStatus | undefined) ?? { kind: "noVideo" } });
          return;
        }
        // An unsupported site never gets a content script.
        if (!isSupportedDomain || attempt === STATUS_RETRIES) {
          setStatus({ kind: isSupportedDomain ? "unreachable" : "unsupported" });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, STATUS_RETRY_DELAY_MS));
      }
    };

    const onMessage = (msg: RuntimeMessage, sender: { tab?: { id?: number } }) => {
      if (msg.type !== STATUS_CHANGED || activeTabId === null) return;
      if (sender.tab?.id !== activeTabId) return;
      setStatus({ kind: "tab", tabId: activeTabId, session: msg.status });
    };

    browser.runtime.onMessage.addListener(onMessage);
    load();

    return () => {
      cancelled = true;
      browser.runtime.onMessage.removeListener(onMessage);
    };
  }, []);

  return status;
};
