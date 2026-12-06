import type { ReactNode } from "react";

// What the shortcuts are called on this keyboard.
const alt = (key: string) => (navigator.userAgent.includes("Mac") ? `⌥${key}` : `Alt+${key}`);
export const REPORT_KEY = alt("R");
export const MANAGER_KEY = alt("M");

// A key for the action it sits in or beside: faint, in the text's own colour, centred in its box.
export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="inline-flex h-4 items-center justify-center rounded-sm border border-current px-1 align-middle font-sans text-3xs leading-none font-normal opacity-50">
    {children}
  </kbd>
);
