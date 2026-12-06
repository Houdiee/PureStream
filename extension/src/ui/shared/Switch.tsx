export const Switch = ({
  on,
  label,
  disabled,
  onChange,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!on)}
    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:pointer-events-none disabled:opacity-40 ${on ? "bg-white/85" : "bg-white/15"}`}
  >
    <span className={`absolute top-0.5 size-4 rounded-full transition-all ${on ? "left-4.5 bg-neutral-900" : "left-0.5 bg-white/60"}`} />
  </button>
);
