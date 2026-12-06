import { type Severity, SEVERITIES, SEVERITY_LABELS } from "../../model";
import { Kbd } from "../shared/Kbd";
import { OPTION, OPTION_OFF, OPTION_ON, SEVERITY_DOT } from "../shared/theme";

// The three severities as choices, each with its dot and description; `keys` shows the 1/2/3 that picks it.
export const SeverityPicker = ({
  selected = null,
  onPick,
  disabled = false,
  keys = false,
}: {
  selected?: Severity | null;
  onPick: (severity: Severity) => void;
  disabled?: boolean;
  keys?: boolean;
}) => (
  <div className="grid grid-cols-3 gap-1">
    {SEVERITIES.map((s) => (
      <button
        key={s}
        onClick={() => onPick(s)}
        disabled={disabled}
        aria-pressed={selected === s}
        className={`flex flex-col items-center gap-0.5 px-1.5 py-1.5 text-center ${OPTION} ${selected === s ? OPTION_ON : OPTION_OFF}`}
      >
        <span className="flex items-center gap-1.5 text-xs">
          <span className={`size-1.5 shrink-0 rounded-full ${SEVERITY_DOT[s]}`} />
          {SEVERITY_LABELS[s].label}
          {keys && <Kbd>{s}</Kbd>}
        </span>
        <span className="text-2xs leading-tight opacity-70">{SEVERITY_LABELS[s].description}</span>
      </button>
    ))}
  </div>
);
