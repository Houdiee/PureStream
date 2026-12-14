import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSaveFailed } from "../../config";
import { useTabStatus, type TabStatus } from "./useTabStatus";
import type { OffReason } from "../../session/session";
import { toggleCommunityReports, toggleEnabled, togglePrompts, toggleSkipPrompts, useConfig } from "./useConfig";
import { FilterSettings } from "./FilterSettings";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, ClipboardIcon, ExternalIcon, GearIcon, HeartIcon, TrashIcon } from "../shared/icons";
import { DONATE_URL } from "../../url";
import { getLogsText } from "../../logger";
import { Switch } from "../shared/Switch";
import {
  CARD,
  CONTROL_DANGER,
  CONTROL_SECONDARY,
  COPIED_MS,
  ICON_BUTTON,
  PAGE,
  PRIMARY_BUTTON,
  SCROLL,
  SECONDARY_BUTTON,
} from "../shared/theme";
import { Kbd, MANAGER_KEY, REPORT_KEY } from "../shared/Kbd";
import { deleteMyDataInBackground, OPEN_REPORT_PANEL, OPEN_SCENE_MANAGER, type TabMessage } from "../../messaging";
import { toMessage } from "../../error";
import type { FetchError } from "../../api/client";
import { ResultAsync } from "neverthrow";
import { sendTabMessage, writeClipboard } from "../../io";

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

// A row of a settings group, as in iOS Settings.
const ROW = "flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left";

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-1.5">
    <h2 className="px-1 text-3xs font-medium tracking-wider text-white/40 uppercase">{title}</h2>
    <div className={`flex flex-col divide-y divide-white/[0.06] overflow-hidden ${CARD}`}>{children}</div>
  </section>
);

const RowText = ({ label, description }: { label: string; description: string }) => (
  <span className="flex min-w-0 flex-col">
    <span className="text-xs font-medium text-white">{label}</span>
    <span className="text-2xs text-white/55">{description}</span>
  </span>
);

const SwitchRow = ({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}) => (
  <div className={ROW}>
    <RowText label={label} description={description} />
    <Switch on={checked} label={label} onChange={onToggle} />
  </div>
);

const ActionRow = ({ label, description, icon, onClick }: { label: string; description: string; icon: ReactNode; onClick: () => void }) => (
  <button onClick={onClick} className={`${ROW} transition-colors hover:bg-white/[0.04]`}>
    <RowText label={label} description={description} />
    <span className="shrink-0 text-white/40">{icon}</span>
  </button>
);

const CopyLogsRow = () => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const written = await writeClipboard(await getLogsText());
    if (written.isErr()) return;
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <ActionRow
      label="Copy logs"
      description={copied ? "Copied" : "To paste into a bug report"}
      icon={copied ? <CheckIcon className="size-4 text-emerald-400" /> : <ClipboardIcon className="size-4" />}
      onClick={() => void copy()}
    />
  );
};

const isFetchError = (error: unknown): error is FetchError =>
  typeof error === "object" && error !== null && String((error as { tag?: unknown }).tag).startsWith("FetchError::");

// Deletes the viewer's shared scenes on the server and everything PureStream keeps in this browser
// (background/delete-data.ts). It can't be undone, so the row asks first, in its own place.
const DeleteDataRow = () => {
  const [step, setStep] = useState<"ask" | "confirm" | "deleting" | "deleted">("ask");
  const [failure, setFailure] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (step === "confirm") cancel.current?.focus();
  }, [step]);
  const remove = async () => {
    setStep("deleting");
    setFailure(null);
    const deleted = await deleteMyDataInBackground();
    if (deleted.isErr()) {
      setFailure(isFetchError(deleted.error) ? toMessage(deleted.error) : "Couldn't clear PureStream's data in this browser");
      return setStep("confirm");
    }
    setStep("deleted");
    setTimeout(() => setStep("ask"), COPIED_MS);
  };
  if (step === "ask" || step === "deleted")
    return (
      <ActionRow
        label="Delete my data"
        description={step === "deleted" ? "Deleted" : "Your shared scenes and everything PureStream keeps in this browser"}
        icon={step === "deleted" ? <CheckIcon className="size-4 text-emerald-400" /> : <TrashIcon className="size-4" />}
        onClick={() => setStep("confirm")}
      />
    );
  return (
    <div className="flex flex-col gap-2 px-3 py-2.5">
      <span className="text-xs font-medium text-white">Delete everything? This can't be undone.</span>
      {failure && <span className="text-2xs text-red-300">{failure}</span>}
      <span className="flex justify-end gap-1.5">
        <button ref={cancel} className={CONTROL_SECONDARY} disabled={step === "deleting"} onClick={() => setStep("ask")}>
          Cancel
        </button>
        <button className={CONTROL_DANGER} disabled={step === "deleting"} onClick={() => void remove()}>
          {step === "deleting" ? "Deleting…" : "Delete"}
        </button>
      </span>
    </div>
  );
};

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

// Settings slides in from the right over the main view, which drifts left and dims (iOS's push).
const SLIDE = "transition-[translate,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none";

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

const SaveFailed = () => <span className="px-1 text-xs text-red-300">Couldn't save that change, so it's back as it was. Try again.</span>;

export const Popup = () => {
  const status = useTabStatus();
  const config = useConfig();
  const [closing, setClosing] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const saveFailed = useSaveFailed();
  const [inSettings, setInSettings] = useState(false);
  const settingsRow = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const shown = useRef(inSettings);
  // Focus follows the slide for the keyboard, but not as the popup opens.
  useEffect(() => {
    if (shown.current === inSettings) return;
    shown.current = inSettings;
    (inSettings ? backButton : settingsRow).current?.focus({ preventScroll: true });
  }, [inSettings]);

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
    <div className={`relative w-max min-w-full overflow-hidden text-white ${PAGE}`}>
      <div inert={inSettings} className={`relative flex flex-col gap-3 p-3 ${SLIDE} ${inSettings ? "-translate-x-1/4 opacity-40" : ""}`}>
        <div className="flex h-7 items-center justify-between gap-1.5">
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <img src="/mark.png" alt="" className="size-5" />
            PureStream
          </span>
          {config && <PowerSwitch on={enabled} onToggle={toggleEnabled} />}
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
          {/* Exactly what was read from the page; a misread is reported with "Report a bug" in Settings. */}
          <span className="truncate text-sm font-medium text-white [contain:inline-size]" title={enabled ? title : undefined}>
            {!enabled
              ? "Nothing is filtered on any site"
              : status.kind === "tab"
                ? (title ?? "No video playing")
                : STATUS_TEXT[status.kind]}
          </span>
        </div>

        {config && (
          <>
            <FilterSettings config={config} />
            {saveFailed && <SaveFailed />}
          </>
        )}

        <button
          ref={settingsRow}
          onClick={() => setInSettings(true)}
          className={`flex items-center justify-between gap-2 px-3 py-2.5 transition-colors hover:bg-white/[0.07] ${CARD}`}
        >
          <span className="flex items-center gap-2 text-xs font-medium">
            <GearIcon className="size-4 text-white/55" />
            Settings
          </span>
          <ChevronRightIcon className="size-4 text-white/40" />
        </button>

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

      {/* The main view's size, which is the popup's: fixed, so Settings scrolls under its header instead. On top
          (z-10) once it stops moving, when the main view, still moved and dimmed, would otherwise paint over it. */}
      <div
        inert={!inSettings}
        className={`absolute inset-0 z-10 flex flex-col ${SLIDE} ${PAGE} ${inSettings ? "" : "translate-x-[calc(100%+2rem)]"} shadow-[-12px_0_24px_-12px_rgb(0_0_0/0.7)]`}
      >
        <div className="flex h-7 shrink-0 items-center gap-1 m-3 mb-0">
          <button ref={backButton} onClick={() => setInSettings(false)} aria-label="Back" className={`-ml-1.5 ${ICON_BUTTON}`}>
            <ChevronLeftIcon className="size-4" />
          </button>
          <h1 className="text-sm font-medium">Settings</h1>
        </div>
        <div className={`flex min-h-0 flex-1 flex-col gap-3 p-3 ${SCROLL}`}>
          {config && (
            <Group title="Filtering">
              <SwitchRow
                label="Community reports"
                description="Use the reports of other users"
                checked={config.communityReportsEnabled}
                onToggle={toggleCommunityReports}
              />
              <SwitchRow
                label="Check scenes for everyone"
                description="After a scene, ask if it was right"
                checked={config.promptsEnabled}
                onToggle={togglePrompts}
              />
              <SwitchRow
                label="Report skips for everyone"
                description="When you skip ahead, ask what it was"
                checked={config.skipPromptsEnabled}
                onToggle={toggleSkipPrompts}
              />
            </Group>
          )}
          {saveFailed && <SaveFailed />}
          <Group title="Privacy">
            <DeleteDataRow />
          </Group>
          <Group title="Help">
            <CopyLogsRow />
            <ActionRow
              label="Report a bug"
              description="Opens the form on GitHub"
              icon={<ExternalIcon className="size-3.5" />}
              onClick={() => void openTab(BUG_REPORT_URL)}
            />
          </Group>
          <Group title="About">
            <div className={ROW}>
              <span className="text-xs font-medium">Version</span>
              <span className="text-xs text-white/55 tabular-nums">{browser.runtime.getManifest().version}</span>
            </div>
          </Group>
        </div>
      </div>
    </div>
  );
};
