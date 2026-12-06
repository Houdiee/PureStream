import { Toast } from "@base-ui/react";
import { useEffect, useRef, useState } from "react";
import { type ToastBar, type ToastData, type ToastTone, type ToastAction } from "../../toast";
import { CheckIcon, CloseIcon, ErrorIcon, HeartIcon, InfoIcon, QuestionIcon, WarnIcon } from "../shared/icons";
import { CONTROL_SECONDARY, ICON_BUTTON, PANEL_WIDTH, SEVERITY_DOT, SURFACE } from "../shared/theme";
import { useReportKeys } from "./shortcuts";
import { ToastBoundary } from "./PanelBoundary";

const TONE_ICONS: Record<ToastTone, React.ReactNode> = {
  success: <CheckIcon />,
  info: <InfoIcon />,
  warn: <WarnIcon />,
  error: <ErrorIcon />,
};

// The tone shows in the icon and the countdown bar.
const TONE_STYLES: Record<ToastTone, { icon: string; bar: string }> = {
  success: { icon: "text-emerald-400", bar: "bg-emerald-400/50" },
  info: { icon: "text-white/75", bar: "bg-white/35" },
  warn: { icon: "text-amber-300", bar: "bg-amber-300/50" },
  error: { icon: "text-red-400", bar: "bg-red-400/50" },
};

// Marks each toast in the page, for the live tests' probe.
export const TOAST_MARK = "data-purestream-toast";

type ToastObject = ReturnType<typeof Toast.useToastManager<ToastData>>["toasts"][number];

// A part of the message that brightens for a moment when it changes in place (the skip question's seconds counting
// up), so the change is seen without the toast moving.
const Emphasis = ({ text, className = "font-medium" }: { text: string; className?: string }) => {
  const [changes, setChanges] = useState(0);
  const shown = useRef(text);
  useEffect(() => {
    if (shown.current === text) return;
    shown.current = text;
    setChanges((n) => n + 1);
  }, [text]);
  return (
    <span key={changes} className={className} style={changes ? { animation: "purestream-flash 700ms ease-out" } : undefined}>
      {text}
    </span>
  );
};

// **bold** markers instead of JSX, since callers are plain .ts modules.
const renderMessage = (message: string) =>
  message
    .split(/(\*\*.+?\*\*)/g)
    .map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <Emphasis key={i} text={part.slice(2, -2)} /> : part));

const ActionButton = ({ action, className = "flex-1" }: { action: ToastAction; className?: string }) => (
  <button
    onClick={action.onClick}
    className={`flex items-center justify-center gap-1.5 whitespace-nowrap ${className} ${CONTROL_SECONDARY}`}
  >
    {action.severity && <span className={`size-2 shrink-0 rounded-full ${SEVERITY_DOT[action.severity]}`} />}
    {action.label}
  </button>
);

// Timed from when the bar began (`at`, fixed at the first render), so it empties as the toast closes; by transform,
// which runs off a busy player page's main thread (live: a width animation stalled).
const DrainBar = ({ bar, color }: { bar: NonNullable<ToastBar>; color: string }) => {
  const [delay] = useState(() => bar.at - performance.now());
  return (
    <div
      className={`absolute bottom-0 left-0 h-0.5 w-full origin-left ${color}`}
      style={
        bar.ms
          ? ({ "--from": bar.from, animation: `purestream-drain ${bar.ms}ms linear ${delay}ms forwards` } as React.CSSProperties)
          : { transform: `scaleX(${bar.from})` }
      }
    />
  );
};

// A toast's inline action is one width, so "Stop" and "Watch it" match.
const INLINE_WIDTH = "min-w-21 shrink-0";

const ToastItem = ({ toast }: { toast: ToastObject }) => {
  const tone = toast.data?.tone ?? "info";
  const toneStyles = TONE_STYLES[tone];
  const icon = toast.data?.heart ? <HeartIcon /> : toast.data?.isQuestion ? <QuestionIcon /> : TONE_ICONS[tone];
  const buttons = toast.data?.buttons;
  // Answers in a row under the message, a single action beside it. "Timing off? Adjust" opens the editor, so it
  // sits in the message, not among the answers.
  const answers = buttons && "actions" in buttons ? buttons.actions : [];
  const single = buttons && !("actions" in buttons) ? buttons : null;
  const fix = toast.data?.fix;
  const bar = toast.data?.bar;
  const keyed = answers.filter((a) => a.key);
  useReportKeys(
    // Not while it closes (300 ms): its answer is already given.
    keyed.length && toast.transitionStatus !== "ending"
      ? (key) => {
          const answer = keyed.find((a) => a.key === key);
          answer?.onClick();
          return !!answer;
        }
      : null,
  );

  return (
    <Toast.Root
      toast={toast}
      {...{ [TOAST_MARK]: "" }}
      onClick={(e) => e.stopPropagation()}
      className={`
        relative flex overflow-hidden text-white ${PANEL_WIDTH} ${SURFACE}
        transition-all duration-300 ease-in-out
        data-[starting-style]:-translate-y-2 data-[starting-style]:opacity-0
        data-[ending-style]:opacity-0 data-[ending-style]:scale-95 data-[ending-style]:pointer-events-none
      `}
    >
      <div className="flex w-full flex-col gap-3 p-4">
        <div className="flex w-full items-center gap-2.5">
          <span className={`size-4 shrink-0 ${toneStyles.icon}`}>{icon}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Toast.Title className="text-sm leading-snug font-normal text-white">
              {renderMessage(toast.data?.message ?? "")}
              {toast.data?.aside && <Emphasis text={toast.data.aside} className="ml-1.5 text-white/55 tabular-nums" />}
            </Toast.Title>
            {(toast.data?.detail || fix) && (
              <Toast.Description className="text-xs text-white/55">
                {toast.data?.detail}
                {toast.data?.detail && fix && " · "}
                {fix && (
                  <>
                    Timing off?{" "}
                    <button onClick={fix} className="font-medium text-white/85 underline-offset-2 hover:text-white hover:underline">
                      Adjust
                    </button>
                  </>
                )}
              </Toast.Description>
            )}
          </div>
          {single?.action && <ActionButton action={single.action} className={INLINE_WIDTH} />}
          <Toast.Close aria-label="Close" className={ICON_BUTTON}>
            <CloseIcon className="size-3.5" />
          </Toast.Close>
        </div>
        {answers.length > 0 && (
          <div className="flex w-full gap-1.5">
            {answers.map((action, i) => (
              <ActionButton key={i} action={action} />
            ))}
          </div>
        )}
      </div>
      {bar && <DrainBar key={bar.at} bar={bar} color={toneStyles.bar} />}
    </Toast.Root>
  );
};

// Top centre, clear of the panels in the top-right corner. In a window too narrow for both, an open
// panel (`besidePanel`) pushes the toasts to the top left.
export const ToastViewport = ({ besidePanel }: { besidePanel: boolean }) => {
  const { toasts } = Toast.useToastManager<ToastData>();

  return (
    <Toast.Viewport
      className={`fixed top-4 left-1/2 z-[2147483647] flex -translate-x-1/2 flex-col items-center gap-3 outline-none ${besidePanel ? "max-[1300px]:left-4 max-[1300px]:translate-x-0" : ""}`}
    >
      {toasts.map((t) => (
        <ToastBoundary key={t.id}>
          <ToastItem toast={t} />
        </ToastBoundary>
      ))}
    </Toast.Viewport>
  );
};
