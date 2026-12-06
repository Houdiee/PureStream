import { useEffect, useRef, useState } from "react";
import type { Platform } from "../../platforms/platform";
import { contentTimeNow, formatContentTime, seekContent } from "../../playback/content-time";
import type { SceneRow } from "../../scenes/scene-rules";
import type { SceneStore } from "../../scenes/scene-store";
import { countsFor } from "../../scenes/segment";
import { MAX_REPORT_SECONDS, overlapsSameSeverity, type Range, type Severity, SEVERITY_LABELS } from "../../model";
import { useContentTime } from "./useContentTime";
import { PREVIEW_MARGIN_SECONDS, usePreview } from "./usePreview";
import { setFilteringExempt, setFilteringDraft, setFilteringSuspended } from "../../playback/filtering";
import { markedTime, useReportKeys } from "./shortcuts";
import { openSceneManager } from "./panels";
import { formatLength, hundredths } from "../../time";
import { LAST_CHANCE_MS, toast } from "../../toast";
import { currentConfig } from "../../config";
import { TimeStepper } from "./TimeStepper";
import { TooltipButton } from "../shared/TooltipButton";
import { Switch } from "../shared/Switch";
import { Kbd, REPORT_KEY } from "../shared/Kbd";
import { PauseIcon, PlayIcon, RevertIcon } from "../shared/icons";
import { CONTROL, CONTROL_PRIMARY, CONTROL_SECONDARY, OPTION, OPTION_OFF, OPTION_ON, SEVERITY_DOT } from "../shared/theme";
import { isDirty, reportedOf, saveAction, sharedAtOpenOf } from "./editor-rules";
import { SeverityPicker } from "./SeverityPicker";

const LINK = "text-white/75 underline underline-offset-2 transition-colors hover:text-white";

// The heading's buttons, at the editor's control size.
const HEADING_BUTTON = `${CONTROL_SECONDARY} flex shrink-0 items-center justify-center gap-1.5 tabular-nums`;

const TimeField = ({
  label,
  value,
  disabled,
  nowDisabled,
  onChange,
  onJump,
  onNow,
}: {
  label: string;
  value: number | null;
  disabled?: boolean;
  // "Now" would set nothing new (the video hasn't passed the start yet).
  nowDisabled?: boolean;
  onChange: (time: number) => void;
  onJump: (time: number) => void;
  onNow: () => void;
}) => (
  <div className={`flex min-w-0 items-center gap-1.5 ${disabled ? "opacity-40" : ""}`}>
    <span className="w-7 shrink-0 text-2xs text-white/55">{label}</span>
    {value === null ? (
      <span className="flex h-7 min-w-0 flex-1 items-center justify-center rounded-md bg-white/[0.06] text-xs text-white/35">–:––</span>
    ) : (
      <TimeStepper time={value} onTimeChange={onChange} onJump={() => onJump(value)} />
    )}
    <TooltipButton
      label="Set to the current time"
      onClick={onNow}
      disabled={disabled || nowDisabled}
      className={`shrink-0 ${CONTROL_SECONDARY}`}
    >
      Now
    </TooltipButton>
  </div>
);

// The scene editor: timing, severity and who it's for.
// - With `scene`: in place in the scene manager. Only what changed is saved.
// - Without: a new scene, in the report panel. The fields unlock in order (start, end, then the
//   severity, judged once the whole scene has been seen).
export const SceneEditor = ({
  platform,
  scenes,
  scene,
  initialStart,
  onDraft,
  onRecording,
  onClose,
}: {
  platform: Platform;
  scenes: SceneStore;
  scene?: SceneRow;
  // A new scene's start, already marked (Alt+R).
  initialStart?: number;
  // The range being edited, for the manager's timeline.
  onDraft?: (range: { start: number; end: number; severity: Severity | null } | null) => void;
  // A new scene's start while its end is still to be marked, for the REC indicator.
  onRecording?: (since: number | null) => void;
  onClose: () => void;
}) => {
  const video = () => platform.getVideoElement().unwrapOr(null);
  const seek = (time: number) => void seekContent(time);
  // The live time, to the hundredth, not a polled one, which lags a playing video.
  const now = () => {
    const time = contentTimeNow();
    return time === null ? null : hundredths(time);
  };

  const contentTime = useContentTime();

  const [start, setStart] = useState<number | null>(scene?.start ?? initialStart ?? null);
  const [end, setEnd] = useState<number | null>(scene?.end ?? null);
  const [severity, setSeverity] = useState<Severity | null>(scene?.severity ?? null);
  const [share, setShare] = useState(sharedAtOpenOf(scene));
  const [saving, setSaving] = useState(false);
  // The second step of "Flag as wrong": a confirmation in place of the fields.
  const [flagging, setFlagging] = useState(false);
  // The row's own on/off switch: off, the scene plays unfiltered, so its edges can be seen while editing.
  const filtered = !scene?.off;
  const root = useRef<HTMLDivElement>(null);
  // Still open once a save comes back. If not, closing would close whatever the viewer opened since; the thanks
  // still shows (a saved scene takes a new key, which also unmounts its editor).
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  // Both times set and in order; with a severity too, what Save would file.
  const range = start !== null && end !== null && end > start ? { start, end } : null;
  const backwards = start !== null && end !== null && end <= start;
  const draft: Range | null = range && severity !== null ? { ...range, severity } : null;

  // Editing keeps the video filtered, with the draft in place of the scene. Reporting suspends all
  // filtering while the viewer scrubs to find the scene.
  useEffect(() => {
    if (scene) {
      setFilteringExempt(scene.key);
      root.current?.scrollIntoView({ block: "nearest" });
    } else {
      setFilteringSuspended(true);
    }
    return () => {
      setFilteringExempt(null);
      setFilteringDraft(null);
      setFilteringSuspended(false);
    };
  }, []);

  useEffect(() => {
    if (!scene) return;
    setFilteringDraft(filtered ? draft : null);
  }, [start, end, severity, filtered]);

  const preview = usePreview(platform, range, filtered, contentTime.time);

  useEffect(() => {
    onDraft?.(range && { ...range, severity });
    return () => onDraft?.(null);
  }, [start, end, severity]);

  const reported = scene ? reportedOf(scene) : null;
  const timingChanged = !!reported && (start !== reported.start || end !== reported.end);
  const severityChanged = !!reported && severity !== reported.severity;
  const dirty = isDirty(scene, draft, share);
  // A new scene over one already there at that severity, among the rows the scene manager shows (not a flagged one,
  // nor someone else's with Community reports off): editing that one is what's wanted.
  const existing =
    !scene && draft
      ? scenes.rows().find((s) => overlapsSameSeverity(s, draft) && s.off !== "flagged" && countsFor(currentConfig())(s))
      : undefined;

  // `toSave`: the draft, or a new scene submitted from the keyboard before its severity is in state.
  const save = async (toSave: Range | null = draft) => {
    const action = saveAction(scene, toSave, share, toSave === draft && !dirty);
    switch (action.kind) {
      case "close":
        return onClose();
      case "makePersonal": {
        setSaving(true);
        const key = scenes.makePersonal(action.key);
        if (key && action.edit) scenes.upvote(action.edit, { replaces: { key }, personal: true });
        // Withdrawing the shared report is a save: thanked once it's through (the scene store shows why if not).
        if (await scenes.flush()) {
          toast.success("Saved just for you");
          if (open.current) onClose();
        } else if (open.current) setSaving(false);
        return;
      }
      case "override":
        scenes.overrideSeverity(action.key, action.severity);
        toast.success("Saved just for you");
        return onClose();
      case "revert":
        scenes.revert(action.key);
        toast.success("Back to what was reported");
        return onClose();
      case "upvote":
        // Refused past the API's limit: the store says why, and the editor stays open.
        if (!scenes.upvote(action.range, { replaces: action.replaces, personal: action.personal })) return;
        setSaving(true);
        const saved = action.personal || (await scenes.flush());
        if (saved) {
          toast.success(
            action.personal ? "Saved just for you" : scene ? "Thanks, your correction is shared" : "Thanks, your report is shared",
          );
          if (open.current) onClose();
        } else if (open.current) {
          // The scene store already showed why; staying open lets the viewer try again.
          setSaving(false);
        }
    }
  };

  // A report is at most MAX_REPORT_SECONDS long, so End never goes further from Start.
  const withinCap = (time: number) => (start === null ? time : Math.min(time, hundredths(start + MAX_REPORT_SECONDS)));
  const endAt = (time: number | null) => {
    if (time === null || (start !== null && time <= start)) return;
    setEnd(withinCap(time));
  };
  const startAt = (time: number) => {
    setStart(time);
    setEnd((e) => (e !== null && e - time > MAX_REPORT_SECONDS ? hundredths(time + MAX_REPORT_SECONDS) : e));
  };
  // End's "Now". Pausing keeps a new scene's end on screen while the severity is chosen.
  const endNow = () => {
    if (!scene) video()?.pause();
    endAt(now());
  };

  // A new scene from the keyboard: Alt+R marks the start, then the end; 1, 2 or 3 submits at that severity.
  useReportKeys(
    scene
      ? null
      : (key) => {
          if (key === "mark") {
            if (start === null) {
              void markedTime().then((time) => time !== null && setStart(time));
              return true;
            }
            void markedTime().then(endAt);
            return true;
          }
          if (start === null || end === null || backwards || saving) return false;
          if (key !== "1" && key !== "2" && key !== "3") return false;
          const picked = Number(key) as Severity;
          setSeverity(picked);
          void save({ start, end, severity: picked });
          return true;
        },
  );
  useEffect(() => {
    onRecording?.(start !== null && end === null ? start : null);
  }, [start, end]);

  // Someone else's scene that isn't there at all: one vote against it, as "Nothing sexual" on the question.
  const flagNotThere = async () => {
    if (!scene || !reported) return;
    if (!scenes.downvote(reported)) return;
    setSaving(true);
    if (!(await scenes.flush())) {
      if (open.current) setSaving(false);
      return;
    }
    toast.info("Flagged as wrong", {
      action: { label: "Undo", onClick: () => scenes.setFiltered(scene.key, true) },
      duration: LAST_CHANCE_MS,
    });
    if (open.current) onClose();
  };

  const summary = () => {
    if (backwards) return "The end must be after the start";
    if (start === null)
      return (
        <>
          Play to where the scene starts, then press Now <Kbd>{REPORT_KEY}</Kbd>
        </>
      );
    if (end === null)
      return (
        <>
          Play to where it ends, then press Now <Kbd>{REPORT_KEY}</Kbd>
        </>
      );
    return scene ? `${formatContentTime(start)}–${formatContentTime(end)}` : `${formatLength(end - start)} long`;
  };

  // One revert for everything changed from what everyone else has (to undo only the severity, pick it).
  const changedFromReported = reported && (timingChanged || severityChanged);
  const resetToReported = () => {
    if (!reported) return;
    setStart(reported.start);
    setEnd(reported.end);
    setSeverity(reported.severity);
  };

  return (
    <div ref={root} className={`flex flex-col gap-2.5 ${scene ? "rounded-lg bg-white/[0.06] py-1.5 pr-1.5 pl-2" : ""}`}>
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {scene && severity !== null && (
            <span className="flex h-6 items-center gap-1.5">
              <span className={`size-2 shrink-0 rounded-full ${SEVERITY_DOT[severity]}`} />
              <span className="text-sm text-white">{SEVERITY_LABELS[severity].label}</span>
              {changedFromReported && !flagging && (
                <TooltipButton
                  label={`Back to what was reported (${SEVERITY_LABELS[reported.severity].label} · ${formatContentTime(reported.start)}–${formatContentTime(reported.end)})`}
                  onClick={resetToReported}
                >
                  <RevertIcon className="size-3.5" />
                </TooltipButton>
              )}
            </span>
          )}
          <span
            className={`tabular-nums ${scene ? "pl-3.5 text-2xs" : "text-xs"} ${backwards ? "text-amber-300" : scene ? "text-white/55" : "text-white/75"}`}
          >
            {summary()}
          </span>
        </div>
        {scene && (
          <div className="flex shrink-0 items-center gap-1">
            <TooltipButton
              label={preview.previewing ? "Pause and end the preview" : `Watch your edit, from ${PREVIEW_MARGIN_SECONDS} s before`}
              onClick={preview.toggle}
              disabled={!range}
              className={`min-w-28 ${HEADING_BUTTON} ${preview.previewing ? "text-white" : ""}`}
            >
              {preview.previewing ? <PauseIcon className="size-3.5" /> : <PlayIcon className="size-3.5" />}
              {preview.previewing ? preview.status : "Preview"}
            </TooltipButton>
            <span className="ml-2 flex">
              <Switch
                on={filtered}
                disabled={scene.off === "flagged"}
                label={filtered ? "Stop filtering it for you" : "Filter it for you"}
                onChange={(on) => scenes.setFiltered(scene.key, on)}
              />
            </span>
          </div>
        )}
      </div>

      {flagging ? (
        <div className="flex flex-col gap-2.5 pl-3.5">
          <p className="text-xs leading-snug text-white/75">
            Flag this scene as wrong? Use this when nothing sexual happens in it. If only the timing or severity is off, change those
            instead.
          </p>
          <div className="flex justify-end gap-1.5 border-t border-white/10 pt-2.5">
            <button onClick={() => setFlagging(false)} disabled={saving} className={CONTROL_SECONDARY}>
              Back
            </button>
            <button
              onClick={flagNotThere}
              disabled={saving}
              className={`${CONTROL} bg-red-400/90 px-3 font-medium text-white hover:bg-red-400 disabled:opacity-40`}
            >
              Flag scene
            </button>
          </div>
        </div>
      ) : (
        <div className={`flex flex-col gap-2.5 ${scene ? "pl-3.5" : ""}`}>
          <div className="flex flex-col gap-1">
            <div className="grid grid-cols-2 gap-3">
              <TimeField
                label="Start"
                value={start}
                onChange={(t) => {
                  startAt(t);
                  // A filtered scene would be skipped or hidden from its start: its edge shows from just before.
                  seek(scene && filtered ? Math.max(0, t - PREVIEW_MARGIN_SECONDS) : t);
                }}
                onJump={seek}
                nowDisabled={!contentTime.known}
                onNow={() => startAt(now() ?? start ?? 0)}
              />
              <TimeField
                label="End"
                value={end}
                disabled={start === null}
                nowDisabled={!contentTime.known || (start !== null && contentTime.time <= start)}
                onChange={(t) => {
                  setEnd(withinCap(t));
                  seek(withinCap(t));
                }}
                onJump={seek}
                onNow={endNow}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            {!scene && <span className={`text-xs ${end === null ? "text-white/35" : "text-white/75"}`}>How severe was it?</span>}
            <SeverityPicker selected={severity} onPick={setSeverity} disabled={end === null} keys={!scene} />
            {existing && (
              <span className="flex flex-wrap items-center gap-x-1.5 text-2xs text-white/55 tabular-nums">
                There's already a {SEVERITY_LABELS[existing.severity].label.toLowerCase()} scene at {formatContentTime(existing.start)}.
                <button onClick={() => openSceneManager({ platform, scenes, edit: existing.key })} className={LINK}>
                  Edit it instead
                </button>
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-2.5">
            <div className="flex items-center gap-1.5">
              <span className="text-2xs text-white/55">For</span>
              <div className="flex gap-0.5">
                {[true, false].map((everyone) => (
                  <button
                    key={String(everyone)}
                    onClick={() => setShare(everyone)}
                    aria-pressed={share === everyone}
                    className={`${CONTROL} px-2 ${OPTION} ${share === everyone ? OPTION_ON : OPTION_OFF}`}
                  >
                    {everyone ? "Everyone" : "Just me"}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-1.5">
              {scene && (
                <button onClick={onClose} disabled={saving} className={`flex items-center gap-1.5 ${CONTROL_SECONDARY}`}>
                  Cancel
                  <Kbd>Esc</Kbd>
                </button>
              )}
              <button onClick={() => void save()} disabled={!dirty || saving} className={CONTROL_PRIMARY}>
                {saving ? "Saving…" : scene ? "Save" : "Submit"}
              </button>
            </div>
          </div>
          {/* Rare, and a vote for everyone: a quiet link, red on hover. */}
          {scene && scene.origin === "community" && (
            <button
              type="button"
              onClick={() => setFlagging(true)}
              className="self-start text-2xs text-white/55 underline underline-offset-2 transition-colors hover:text-red-400"
            >
              Nothing sexual here? Flag it as wrong
            </button>
          )}
        </div>
      )}
    </div>
  );
};
