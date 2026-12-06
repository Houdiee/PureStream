import { useState } from "react";
import { useSaveFailed } from "../../config";
import { useTabStatus, type TabStatus } from "./useTabStatus";
import type { OffReason } from "../../session/session";
import { toggleCommunityReports, toggleEnabled, togglePrompts, useConfig } from "./useConfig";
import { FilterSettings } from "./FilterSettings";
import { BugIcon, CheckIcon, ClipboardIcon, HeartIcon } from "../shared/icons";
import { DONATE_URL } from "../../url";
import { getLogsText } from "../../logger";
import { Switch } from "../shared/Switch";
import { CARD, COPIED_MS, ICON_BUTTON_BASE, PAGE, PRIMARY_BUTTON, SECONDARY_BUTTON } from "../shared/theme";
import { Kbd, MANAGER_KEY, REPORT_KEY } from "../shared/Kbd";
import { OPEN_REPORT_PANEL, OPEN_SCENE_MANAGER, type TabMessage } from "../../messaging";
import { ResultAsync } from "neverthrow";
import { sendTabMessage, writeClipboard } from "../../io";

const CopyLogsButton = () => {
  const [copied, setCopied] = useState(false);

  const handleClick = async () => {
    const written = await writeClipboard(await getLogsText());
    if (written.isErr()) return;
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };

  return (
    <button
      onClick={handleClick}
      title={copied ? "Logs copied" : "Copy logs"}
      aria-label="Copy logs"
      className={`${ICON_BUTTON_BASE} hover:text-white`}
    >
      {copied ? <CheckIcon className="size-4 shrink-0" /> : <ClipboardIcon className="size-4 shrink-0" />}
    </button>
  );
};

const openTab = ResultAsync.fromThrowable((url: string) => browser.tabs.create({ url }));

// The popup's last line, small and quiet; its heart fills red on hover.
const SupportLink = () => (
  <button
    onClick={() => void openTab(DONATE_URL)}
    className="group mx-auto -mt-1 flex items-center gap-1 rounded px-1.5 py-0.5 text-3xs text-white/40 transition-colors hover:text-white/75"
  >
    <HeartIcon className="size-2.5 transition-colors group-hover:fill-red-500 group-hover:text-red-500" />
    Support PureStream
  </button>
);
// The repo's bug report form (.github/ISSUE_TEMPLATE/bug_report.yml), which asks for the copied logs.
const BUG_REPORT_URL = "https://github.com/Houdiee/PureStream/issues/new?template=bug_report.yml";

const ReportBugButton = () => (
  <button
    onClick={() => void openTab(BUG_REPORT_URL)}
    title="Report a bug"
    aria-label="Report a bug"
    className={`${ICON_BUTTON_BASE} hover:text-red-400/80`}
  >
    <BugIcon className="size-4 shrink-0" />
  </button>
);

const SwitchRow = ({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onToggle: () => void;
}) => (
  <div className="flex items-center justify-between gap-6">
    <div className="flex min-w-0 flex-col">
      <span className="text-xs font-medium text-white">{label}</span>
      {description && <span className="text-2xs text-white/55">{description}</span>}
    </div>
    <Switch on={checked} label={label} onChange={onToggle} />
  </div>
);

// The switch for all of PureStream: it says ON or OFF, so its job is plain and it isn't taken for a setting.
const PowerSwitch = ({ on, onToggle }: { on: boolean; onToggle: () => void }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label="PureStream"
    onClick={onToggle}
    className={`relative h-6 w-14 shrink-0 rounded-full text-3xs font-semibold tracking-wide transition-colors ${on ? "bg-white/85 text-neutral-900" : "bg-white/15 text-white/60"}`}
  >
    <span className={`absolute top-1/2 -translate-y-1/2 ${on ? "left-2.5" : "right-2.5"}`}>{on ? "ON" : "OFF"}</span>
    <span className={`absolute top-1 size-4 rounded-full transition-all ${on ? "left-9 bg-neutral-900" : "left-1 bg-white/60"}`} />
  </button>
);

const OFF_TEXT: Record<OffReason, string> = {
  ads: "Off: this video has ads",
  clock: "Off: couldn't read the player's clock",
  adsUnseen: "Off: this site's ads can't be seen yet",
  adsMissed: "Off: couldn't follow this video's ads",
};

const STATUS_TEXT: Record<Exclude<TabStatus["kind"], "tab">, string> = {
  loading: "…",
  unsupported: "This site isn't supported",
  unreachable: "Refresh the page to start PureStream",
};

export const Popup = () => {
  const status = useTabStatus();
  const config = useConfig();
  const [closing, setClosing] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const saveFailed = useSaveFailed();

  const enabled = config?.enabled ?? true;
  // The tab, while its session is filtering.
  const activeTab = enabled && status.kind === "tab" && status.session.kind === "active" ? status : null;
  const active = activeTab !== null;
  const title = status.kind === "tab" && status.session.kind !== "noVideo" ? status.session.title : undefined;
  const off = status.kind === "tab" && status.session.kind === "off" ? status.session : null;

  // Closes once the page has it; if it can't be reached, stays open to say so.
  const sendAndClose = (type: TabMessage["type"]) => () => {
    if (!activeTab) return;
    setClosing(true);
    void sendTabMessage(activeTab.tabId, { type }).match(
      () => setTimeout(() => window.close(), 200),
      () => {
        setClosing(false);
        setUnreachable(true);
      },
    );
  };

  return (
    // As wide as its widest line; what was read from the page is cut to fit instead.
    <div className={`flex w-max min-w-full flex-col gap-3 p-3 text-white ${PAGE}`}>
      <div className="flex items-center justify-between gap-1.5">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <img src="/mark.png" alt="" className="size-5" />
          PureStream
        </span>
        <div className="flex items-center gap-2">
          <CopyLogsButton />
          <ReportBugButton />
          {config && <PowerSwitch on={enabled} onToggle={toggleEnabled} />}
        </div>
      </div>

      <div className={`flex flex-col gap-1 px-3 py-2.5 ${CARD}`}>
        <div className="flex items-center gap-2">
          <span
            className={`size-2 shrink-0 rounded-full ${!enabled ? "bg-white/30" : status.kind === "loading" ? "animate-pulse bg-white/10" : active ? "bg-emerald-400" : off ? "bg-amber-300" : "bg-white/30"}`}
          />
          <span className="text-xs font-medium text-white/75">
            {!enabled ? "Off" : status.kind === "loading" ? "Checking…" : active ? "Active" : off ? OFF_TEXT[off.reason] : "Inactive"}
          </span>
        </div>
        {/* Exactly what was read from the page; a misread is reported with the bug button. */}
        <span className="truncate text-sm font-medium text-white [contain:inline-size]" title={enabled ? title : undefined}>
          {!enabled ? "Nothing is filtered on any site" : status.kind === "tab" ? (title ?? "No video playing") : STATUS_TEXT[status.kind]}
        </span>
      </div>

      {config && (
        <>
          <FilterSettings config={config} />

          <div className={`flex flex-col gap-2.5 px-3 py-2.5 ${CARD}`}>
            <SwitchRow
              label="Community reports"
              description="Use the reports of other users"
              checked={config.communityReportsEnabled}
              onToggle={toggleCommunityReports}
            />
            <SwitchRow
              label="Feedback prompts"
              description="Ask about scenes you saw or skipped"
              checked={config.promptsEnabled}
              onToggle={togglePrompts}
            />
          </div>
          {saveFailed && <span className="px-1 text-xs text-red-300">Couldn't save that change, so it's back as it was. Try again.</span>}
        </>
      )}

      <div className="flex flex-col gap-2">
        <button
          onClick={sendAndClose(OPEN_SCENE_MANAGER)}
          disabled={!active || closing}
          className={`w-full flex items-center justify-center gap-2 ${SECONDARY_BUTTON}`}
        >
          Manage scenes
          <Kbd>{MANAGER_KEY}</Kbd>
        </button>
        <button
          onClick={sendAndClose(OPEN_REPORT_PANEL)}
          disabled={!active || closing}
          className={`w-full flex items-center justify-center gap-2 ${PRIMARY_BUTTON}`}
        >
          Report a scene
          <Kbd>{REPORT_KEY}</Kbd>
        </button>
        {unreachable && <span className="px-1 text-xs text-red-300">Couldn't reach the page. Refresh it and try again.</span>}
      </div>

      <SupportLink />
    </div>
  );
};
