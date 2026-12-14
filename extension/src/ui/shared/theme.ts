import type { Severity } from "../../model";

// The shared look; the rules are in docs/ui.md, _Theme_. Use these, never hand styling.

// The glass. Opaque on Firefox, where a backdrop blur over a playing video lagged.
const GLASS = import.meta.env.FIREFOX
  ? "bg-[radial-gradient(130%_70%_at_50%_0%,rgb(255_255_255/0.07),transparent_70%),linear-gradient(to_bottom,rgb(38_38_38),rgb(10_10_10))] inset-shadow-[0_1px_0_rgb(255_255_255/0.06)]"
  : "bg-[radial-gradient(130%_70%_at_50%_0%,rgb(255_255_255/0.07),transparent_70%),linear-gradient(to_bottom,rgb(38_38_38/0.85),rgb(10_10_10/0.92))] inset-shadow-[0_1px_0_rgb(255_255_255/0.06)] backdrop-blur-xl";

// Overlays and toasts floating over the player.
export const SURFACE = `rounded-2xl border border-white/[0.08] shadow-2xl shadow-black/40 ${GLASS}`;

// The width of every corner panel and toast.
export const PANEL_WIDTH = "w-104 max-w-[calc(100vw-var(--spacing)*8)]";
// A corner panel: one padding and one gap between its sections.
export const PANEL = `fixed top-4 right-4 z-[2147483647] flex max-h-[calc(100vh-var(--spacing)*8)] flex-col gap-3 p-4 animate-[purestream-fade_100ms_ease-out] ${PANEL_WIDTH} ${SURFACE}`;

// The popup page, which has nothing behind it to blur.
export const PAGE =
  "bg-[radial-gradient(130%_50%_at_50%_0%,rgb(255_255_255/0.05),transparent_70%),linear-gradient(to_bottom,rgb(38_38_38),rgb(10_10_10))]";

// A group of controls inside a surface.
export const CARD = "rounded-lg bg-white/[0.04]";

// Page-level buttons (the popup's two actions): the large size.
export const PRIMARY_BUTTON =
  "rounded-lg bg-white py-2 text-sm font-medium text-neutral-900 transition-colors hover:bg-white/90 disabled:pointer-events-none disabled:bg-white/10 disabled:text-white/35";
export const SECONDARY_BUTTON =
  "rounded-lg bg-white/[0.06] py-2 text-sm text-white/75 transition-colors hover:bg-white/10 hover:text-white disabled:pointer-events-none disabled:opacity-40";

// Controls inside a panel or toast: one height, one radius, one text size.
export const CONTROL = "h-7 rounded-md text-xs transition-colors";
export const CONTROL_PRIMARY = `${CONTROL} bg-white px-3 font-medium text-neutral-900 hover:bg-white/90 disabled:pointer-events-none disabled:bg-white/10 disabled:text-white/35`;
// Only for what can't be undone ("Delete my data").
export const CONTROL_DANGER = `${CONTROL} bg-red-500 px-3 font-medium text-white hover:bg-red-500/85 disabled:pointer-events-none disabled:opacity-40`;
export const CONTROL_SECONDARY = `${CONTROL} bg-white/[0.07] px-2.5 text-white/75 hover:bg-white/15 hover:text-white disabled:pointer-events-none disabled:opacity-40`;

// A choice in a set (severity, who it's for): the chosen one is filled.
export const OPTION = "rounded-md transition-colors disabled:pointer-events-none disabled:opacity-40";
export const OPTION_ON = "bg-white/20 text-white";
export const OPTION_OFF = "bg-white/[0.04] text-white/75 hover:bg-white/[0.08] hover:text-white";

// How long a copy button shows its tick.
export const COPIED_MS = 1500;

// An unfilled icon button at the control height that turns white on hover: closing a panel or toast, the scene
// manager's link buttons, the popup's back button.
export const ICON_BUTTON =
  "flex size-7 shrink-0 items-center justify-center rounded-md text-white/55 transition-colors hover:bg-white/10 hover:text-white";

// A small label on a row ("Yours").
export const TAG = "shrink-0 rounded bg-white/[0.08] px-1 py-px text-3xs text-white/75";

// A scrolling list inside an overlay.
export const SCROLL = "overflow-y-auto overscroll-contain [scrollbar-color:rgb(255_255_255/0.25)_transparent] [scrollbar-width:thin]";

// Severity colour, wherever a severity is shown.
export const SEVERITY_DOT: Record<Severity, string> = { 1: "bg-yellow-300", 2: "bg-orange-500", 3: "bg-red-500" };

// An open menu or dropdown list.
export const MENU = `flex flex-col rounded-lg border border-white/[0.08] p-1 shadow-2xl shadow-black/50 outline-none ${GLASS} transition-opacity duration-100 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0`;
export const MENU_ITEM =
  "flex cursor-pointer select-none items-center gap-1.5 rounded-md whitespace-nowrap text-white/75 outline-none data-[selected]:bg-white/[0.06] data-[selected]:text-white data-[highlighted]:bg-white/10 data-[highlighted]:text-white";
