import { useEffect, useState } from "react";
import { openReportPanel, keepFocusOnClick, PANEL_MARK, type SceneManagerProps } from "./panels";
import type { SceneRow } from "../../scenes/scene-rules";
import { countsFor } from "../../scenes/segment";
import { plural, type Severity, SEVERITY_LABELS } from "../../model";
import { useLiveConfig } from "../../config";
import { useEscapeToDismiss } from "./useEscapeToDismiss";
import { useContentTime } from "./useContentTime";
import { contentLengthNow, formatContentTime } from "../../playback/content-time";
import { CheckIcon, CloseIcon, EditIcon, LinkIcon, RevertIcon, TrashIcon } from "../shared/icons";
import { Switch } from "../shared/Switch";
import { TooltipButton } from "../shared/TooltipButton";
import { Kbd, REPORT_KEY } from "../shared/Kbd";
import { SceneEditor } from "./SceneEditor";
import { AddFromLink } from "./AddFromLink";
import { COPIED_MS, ICON_BUTTON, PANEL, SCROLL, SEVERITY_DOT, TAG } from "../shared/theme";
import { LAST_CHANCE_MS, toast } from "../../toast";
import { encodeShare, ShareErr } from "../../share/link";
import { writeClipboard } from "../../io";
import { showError } from "../../error";

// Under it, sharing: the link that copies the scenes, and the one that adds them from a link.
const FOOT_LINK = "flex items-center gap-1.5 underline-offset-2 transition-colors hover:underline";

// The panel's last row but one: Report a scene.
const DASHED =
  "rounded-lg border border-dashed border-white/15 py-2 text-xs text-white/75 transition-colors hover:border-white/30 hover:text-white";

const Tag = ({ children }: { children: string }) => <span className={TAG}>{children}</span>;

// The row's tag: what the viewer did. A fix has none: its revert icon says it.
const tagFor = (s: SceneRow) => {
  if (s.off === "flagged") return "Flagged by you";
  if (s.overriddenFrom) return "Changed for you";
  if (s.origin === "community" || s.change === "fixed") return null;
  if (s.origin === "personal") return "Just me";
  return s.change === "confirmed" ? "You confirmed" : "Yours";
};

// The scene manager. The timeline is display-only: jumping into a filtered scene would show nothing
// (Skip) or seek into what the viewer is hiding.
export const SceneManager = ({ platform, scenes, edit, onDismiss }: SceneManagerProps & { onDismiss: () => void }) => {
  const [rows, setRows] = useState(scenes.rows);
  const config = useLiveConfig();
  const [editingKey, setEditing] = useState<string | null>(edit ?? null);
  // A saved edit gives its scene a new key: once the old one is gone from the rows, nothing is being edited.
  const editing = rows.some((s) => s.key === editingKey) ? editingKey : null;
  // Outlined on the timeline while a row is edited.
  const [draft, setDraft] = useState<{ start: number; end: number; severity: Severity | null } | null>(null);
  const contentTime = useContentTime().time;
  // The paste field for a share link, in place of the sharing line.
  const [adding, setAdding] = useState(false);
  // "Copy share link" reads "Link copied" for a moment.
  const [copied, setCopied] = useState(false);
  // Esc leaves an edit or the paste field first, then closes the panel.
  useEscapeToDismiss(() => (editing ? setEditing(null) : adding ? setAdding(false) : onDismiss()));

  useEffect(() => scenes.subscribe(() => setRows(scenes.rows())), [scenes]);

  const shown = rows.filter(countsFor(config));
  const offCount = shown.filter((s) => s.off).length;
  // Neither filtered nor muted by the viewer's settings.
  const unfiltered = (s: SceneRow) => config.severities[s.severity].action === "Nothing" && !config.severities[s.severity].mute;
  // How many more interruptions are coming.
  const toCome = shown.filter((s) => !s.off && !unfiltered(s) && s.end > contentTime).length;
  const scale = Math.max(...shown.map((s) => s.end), 1, contentLengthNow() ?? 0);
  const percent = (t: number) => `${Math.min(t / scale, 1) * 100}%`;

  const remove = (scene: SceneRow) => {
    scenes.remove(scene.key);
    const message =
      scene.origin === "personal" ? "Scene deleted" : scene.change === "confirmed" ? "Confirmation removed" : "Your report was deleted";
    toast.info(message, { action: { label: "Undo", onClick: () => scenes.undoRemove(scene.key) }, duration: LAST_CHANCE_MS });
  };

  // The scenes filtered here, as a link anyone with PureStream can add.
  const shareable = scenes.shareable(config);
  const share = () =>
    void encodeShare({ context: scenes.context, scenes: shareable })
      .andThen((link) => writeClipboard(link).mapErr(ShareErr.Copy))
      .match(
        () => {
          setCopied(true);
          setTimeout(() => setCopied(false), COPIED_MS);
        },
        (error) => showError(error, () => {}),
      );

  const linked = scenes.linked();
  const removeLink = () => {
    const before = scenes.removeLink();
    toast.info("Shared scenes removed", {
      action: { label: "Undo", onClick: () => scenes.restorePersonal(before) },
      duration: LAST_CHANCE_MS,
    });
  };

  const summary = [
    shown.length === 0 ? "Nothing reported yet" : plural(shown.length, "scene"),
    shown.length > 0 && (toCome > 0 ? `${toCome} left` : "none left"),
    offCount > 0 && `${offCount} off for you`,
  ];

  return (
    <div
      className={PANEL}
      {...{ [PANEL_MARK]: "" }}
      onMouseDown={keepFocusOnClick}
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
    >
      <div className="flex shrink-0 items-start justify-between">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium text-white">Scenes</span>
          <span className="text-2xs text-white/55">{summary.filter(Boolean).join(" · ")}</span>
        </div>
        <div className="flex items-center gap-1.5 text-white/55">
          {!editing && <Kbd>Esc</Kbd>}
          <button onClick={onDismiss} aria-label="Close (Esc)" className={ICON_BUTTON}>
            <CloseIcon className="size-3.5" />
          </button>
        </div>
      </div>

      {linked && (
        <div className="flex shrink-0 items-center justify-between gap-3 rounded-lg bg-white/[0.05] px-2.5 py-1.5 text-xs text-white/75">
          <span className="flex items-center gap-1.5">
            <LinkIcon className="size-3" />
            Scenes from a shared link
          </span>
          <button onClick={removeLink} className="font-medium text-white/85 underline-offset-2 hover:text-white hover:underline">
            Remove
          </button>
        </div>
      )}

      {shown.length > 0 && (
        <div className="relative h-1.5 shrink-0 rounded-full bg-white/20">
          <span
            className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-white/40"
            style={{ width: percent(contentTime) }}
          />
          {shown.map((s) => (
            <span
              key={s.key}
              className={`pointer-events-none absolute top-0 h-full min-w-1.5 rounded-full ${SEVERITY_DOT[s.severity]} ${s.off ? "opacity-25" : ""}`}
              style={{ left: percent(s.start), width: percent(s.end - s.start) }}
            />
          ))}
          {draft && (
            <span
              className="pointer-events-none absolute -inset-y-0.5 min-w-1.5 rounded-full ring-1 ring-white"
              style={{ left: percent(draft.start), width: percent(draft.end - draft.start) }}
            />
          )}
          <span
            className="pointer-events-none absolute top-1/2 size-3 -translate-1/2 rounded-full bg-white shadow shadow-black/40"
            style={{ left: percent(contentTime) }}
          />
        </div>
      )}

      {shown.length > 0 && (
        <div className="-mx-2 flex min-h-0 flex-col gap-1">
          <div className="flex shrink-0 justify-end pr-1.5 text-2xs text-white/55">Filtered</div>
          <ul className={`flex min-h-0 flex-col gap-0.5 ${SCROLL}`}>
            {shown.map((s) => {
              if (editing === s.key) {
                return (
                  <li key={s.key}>
                    <SceneEditor platform={platform} scenes={scenes} scene={s} onDraft={setDraft} onClose={() => setEditing(null)} />
                  </li>
                );
              }
              const tag = tagFor(s);
              const info = [
                `${formatContentTime(s.start)}–${formatContentTime(s.end)}`,
                s.off ? "Off" : unfiltered(s) && "Not filtered by your settings",
              ];
              return (
                <li key={s.key} className="flex items-center gap-3 rounded-lg py-1.5 pr-1.5 pl-2 transition-colors hover:bg-white/[0.04]">
                  <div className={`flex min-w-0 flex-1 flex-col gap-0.5 ${s.off ? "opacity-40" : ""}`}>
                    <span className="flex h-6 items-center gap-1.5">
                      <span className={`size-2 shrink-0 rounded-full ${SEVERITY_DOT[s.severity]}`} />
                      {/* Played: a little greyer, never dimmed (dimmed means off). */}
                      <span className={`truncate text-sm ${contentTime >= s.end ? "text-white/75" : "text-white"}`}>
                        {SEVERITY_LABELS[s.severity].label}
                      </span>
                      {s.change === "fixed" && (
                        <TooltipButton
                          label={s.origin === "personal" ? "Revert your change" : "Revert to what was reported"}
                          onClick={() => scenes.revert(s.key)}
                        >
                          <RevertIcon className="size-3.5" />
                        </TooltipButton>
                      )}
                      {s.overriddenFrom && (
                        <TooltipButton
                          label={`Back to ${SEVERITY_LABELS[s.overriddenFrom].label} (changed just for you)`}
                          onClick={() => scenes.overrideSeverity(s.key, null)}
                        >
                          <RevertIcon className="size-3.5" />
                        </TooltipButton>
                      )}
                      {tag && <Tag>{tag}</Tag>}
                      {(s.change === "reported" || s.change === "confirmed") && (
                        <TooltipButton
                          danger
                          label={s.change === "confirmed" && s.origin !== "personal" ? "Remove your confirmation" : "Delete your scene"}
                          onClick={() => remove(s)}
                        >
                          <TrashIcon className="size-3.5" />
                        </TooltipButton>
                      )}
                    </span>
                    <span className="truncate pl-3.5 text-2xs text-white/55 tabular-nums">{info.filter(Boolean).join(" · ")}</span>
                  </div>
                  {/* A flagged scene can't be edited: the flag is taken back first, from the same place. */}
                  {s.off === "flagged" ? (
                    <TooltipButton
                      label="Take back your flag"
                      onClick={() => {
                        scenes.setFiltered(s.key, true);
                        toast.success("Flag taken back");
                      }}
                    >
                      <RevertIcon className="size-3.5" />
                    </TooltipButton>
                  ) : (
                    <TooltipButton label="Edit scene" onClick={() => setEditing(s.key)}>
                      <EditIcon className="size-3.5" />
                    </TooltipButton>
                  )}
                  {/* A flag is a vote for everyone: only its revert takes it back, never this personal switch. */}
                  <Switch
                    on={!s.off}
                    disabled={s.off === "flagged"}
                    label={s.off ? "Filter it for you" : "Stop filtering it for you"}
                    onChange={(on) => scenes.setFiltered(s.key, on)}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <button onClick={() => openReportPanel({ platform, scenes, fromScenes: true })} className={`shrink-0 ${DASHED}`}>
        <span className="flex items-center justify-center gap-1.5">
          + Report a scene
          <Kbd>{REPORT_KEY}</Kbd>
        </span>
      </button>

      {adding ? (
        <AddFromLink scenes={scenes} onClose={() => setAdding(false)} />
      ) : (
        <div className="flex shrink-0 items-center justify-center gap-2 text-2xs text-white/35">
          <button
            onClick={share}
            disabled={shareable.length === 0}
            className={`${FOOT_LINK} ${shareable.length === 0 ? "pointer-events-none" : copied ? "text-emerald-300" : "text-white/75 hover:text-white"}`}
          >
            {copied ? <CheckIcon className="size-3" /> : <LinkIcon className="size-3" />}
            {shareable.length === 0 ? "No scenes to share yet" : copied ? "Link copied" : "Copy share link"}
          </button>
          <span aria-hidden="true">·</span>
          <button onClick={() => setAdding(true)} className={`${FOOT_LINK} text-white/75 hover:text-white`}>
            Add from link
          </button>
        </div>
      )}
    </div>
  );
};
