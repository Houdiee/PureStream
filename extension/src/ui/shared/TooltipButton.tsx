import { useContext, type ReactNode } from "react";
import { Tooltip } from "@base-ui/react";
import { PortalContainer } from "./portal";

const ICON = "flex size-6 shrink-0 items-center justify-center rounded-md transition-colors";

// A button named by a themed tooltip (never the browser's) and its aria-label: an icon beside what it
// changes, or with `className` any button whose short label needs explaining ("Now").
export const TooltipButton = ({
  label,
  onClick,
  danger,
  disabled,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) => {
  const container = useContext(PortalContainer);
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={250}
        aria-label={label}
        onClick={onClick}
        // The trigger's own `disabled` only turns the tooltip off: the button needs it too.
        disabled={disabled}
        render={<button type="button" disabled={disabled} />}
        className={
          className ??
          `${ICON} ${danger ? "text-red-400/80 hover:bg-red-400/15 hover:text-red-400" : "text-white/55 hover:bg-white/10 hover:text-white"}`
        }
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal container={container}>
        <Tooltip.Positioner side="top" sideOffset={4} positionMethod="fixed" className="z-[2147483647]">
          <Tooltip.Popup className="rounded-md border border-white/[0.08] bg-neutral-900/95 px-2 py-1 text-2xs whitespace-nowrap text-white shadow-lg shadow-black/40 transition-opacity duration-100 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0">
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
};
