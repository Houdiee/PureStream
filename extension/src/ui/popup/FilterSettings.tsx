import type { Config, FilterAction } from "../../config";
import { type Severity, SEVERITIES, SEVERITY_LABELS } from "../../model";
import { setAction, toggleMute } from "./useConfig";
import { MuteIcon, SoundIcon } from "../shared/icons";
import { TooltipButton } from "../shared/TooltipButton";
import { Dropdown, type DropdownItem } from "./Dropdown";
import { CARD, SEVERITY_DOT } from "../shared/theme";

const ACTION_ITEMS: DropdownItem<FilterAction>[] = (["Skip", "Blackout", "Blur", "Nothing"] as const).map((a) => ({ value: a, label: a }));

// The icon is the state: a speaker, or crossed out when muted.
const MuteButton = ({ muted, onToggle }: { muted: boolean; onToggle: () => void }) => (
  <TooltipButton
    label={muted ? "Muted during these scenes" : "Sound stays on during these scenes"}
    onClick={onToggle}
    className="flex size-7 shrink-0 items-center justify-center rounded-md text-white/75 transition-colors hover:bg-white/10 hover:text-white"
  >
    {muted ? <MuteIcon className="size-4" /> : <SoundIcon className="size-4" />}
  </TooltipButton>
);

const FilterRow = ({
  severity,
  label,
  description,
  action,
  onAction,
  muted,
  onToggleMute,
}: {
  severity: Severity;
  label: string;
  description?: string;
  action: FilterAction;
  onAction: (action: FilterAction) => void;
  muted: boolean;
  onToggleMute: () => void;
}) => (
  <div className="flex items-center justify-between gap-3">
    <div className="flex min-w-0 flex-col">
      <span className="flex items-center gap-1.5 text-xs font-medium text-white">
        <span className={`size-2 shrink-0 rounded-full ${SEVERITY_DOT[severity]}`} />
        {label}
      </span>
      {description && <span className="truncate pl-3.5 text-2xs text-white/55">{description}</span>}
    </div>
    <div className="flex shrink-0 items-center gap-1.5">
      {action !== "Skip" && <MuteButton muted={muted} onToggle={onToggleMute} />}
      <Dropdown
        value={action}
        items={ACTION_ITEMS}
        onChange={onAction}
        label={`What happens to ${label} scenes`}
        size="h-7 px-2 text-xs"
        fixedWidth
        className="rounded-md bg-white/[0.06] text-white transition-colors hover:bg-white/10 data-[popup-open]:bg-white/10"
      />
    </div>
  </div>
);

export const FilterSettings = ({ config }: { config: Config }) => (
  <div className={`flex flex-col gap-2.5 px-3 py-2.5 ${CARD}`}>
    {SEVERITIES.map((severity) => (
      <FilterRow
        key={severity}
        severity={severity}
        label={SEVERITY_LABELS[severity].label}
        description={SEVERITY_LABELS[severity].description}
        action={config.severities[severity].action}
        onAction={(action) => setAction(severity, action)}
        muted={config.severities[severity].mute}
        onToggleMute={() => toggleMute(severity)}
      />
    ))}
  </div>
);
