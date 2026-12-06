import { useState } from "react";
import { useEscapeToDismiss } from "./useEscapeToDismiss";
import { useContentTime } from "./useContentTime";
import { keepFocusOnClick, PANEL_MARK, type ReportPanelProps } from "./panels";
import { formatClock } from "../../time";
import { SceneEditor } from "./SceneEditor";
import { BackIcon, CloseIcon } from "../shared/icons";
import { TooltipButton } from "../shared/TooltipButton";
import { Kbd } from "../shared/Kbd";
import { ICON_BUTTON, PANEL } from "../shared/theme";

// Red, like a camera's: the one use of red that isn't delete or danger.
const Recording = ({ since, now }: { since: number; now: number }) => (
  <span className="flex items-center gap-1.5 text-2xs font-medium text-red-400 tabular-nums">
    <span className="size-2 animate-pulse rounded-full bg-red-500" />
    REC {formatClock(Math.max(0, now - since), "down")}
  </span>
);

// The report panel: the scene editor for a new scene. Opened from the scene manager (`onBack`), Esc
// and submitting go back there; × always closes.
export const ReportPanel = ({
  platform,
  scenes,
  start,
  onBack,
  onDismiss,
}: ReportPanelProps & { onBack?: () => void; onDismiss: () => void }) => {
  const leave = onBack ?? onDismiss;
  useEscapeToDismiss(leave);
  // The start, while the end is still to be marked.
  const [recordingSince, setRecordingSince] = useState<number | null>(null);
  const contentTime = useContentTime().time;
  return (
    <div
      className={`overflow-y-auto ${PANEL}`}
      {...{ [PANEL_MARK]: "" }}
      onMouseDown={keepFocusOnClick}
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {onBack && (
            <TooltipButton
              label="Back to the scenes"
              onClick={onBack}
              className="-ml-1 flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-white/55 transition-colors hover:bg-white/10 hover:text-white"
            >
              <BackIcon className="size-3.5" />
              <Kbd>Esc</Kbd>
            </TooltipButton>
          )}
          <span className="text-sm font-medium text-white">Report a scene</span>
          {recordingSince !== null && (
            <span className="ml-1.5">
              <Recording since={recordingSince} now={contentTime} />
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-white/55">
          {!onBack && <Kbd>Esc</Kbd>}
          <button onClick={onDismiss} aria-label="Close (Esc)" className={ICON_BUTTON}>
            <CloseIcon className="size-3.5" />
          </button>
        </div>
      </div>
      <SceneEditor platform={platform} scenes={scenes} initialStart={start} onRecording={setRecordingSince} onClose={leave} />
    </div>
  );
};
