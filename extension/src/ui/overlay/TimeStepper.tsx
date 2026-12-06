import { hundredths } from "../../time";
import { contentLengthNow, formatContentTime } from "../../playback/content-time";
import { TooltipButton } from "../shared/TooltipButton";

const STEP =
  "flex h-full w-6 shrink-0 items-center justify-center text-sm leading-none text-white/55 transition-colors hover:bg-white/10 hover:text-white";

// A time with − and + (one second) either side. Clicking the time jumps the video there.
export const TimeStepper = ({ time, onTimeChange, onJump }: { time: number; onTimeChange: (time: number) => void; onJump: () => void }) => (
  <div className="flex h-7 min-w-0 flex-1 items-center overflow-hidden rounded-md bg-white/[0.06]">
    <button type="button" aria-label="One second earlier" onClick={() => onTimeChange(Math.max(0, hundredths(time - 1)))} className={STEP}>
      −
    </button>
    <TooltipButton
      label="Jump to this time"
      onClick={onJump}
      className="h-full min-w-0 flex-1 text-center text-xs text-white tabular-nums transition-colors hover:bg-white/10"
    >
      {formatContentTime(time)}
    </TooltipButton>
    <button
      type="button"
      aria-label="One second later"
      onClick={() => onTimeChange(Math.min(contentLengthNow() ?? Infinity, hundredths(time + 1)))}
      className={STEP}
    >
      +
    </button>
  </div>
);
