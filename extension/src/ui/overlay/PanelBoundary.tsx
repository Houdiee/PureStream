import { Component, type ErrorInfo, type ReactNode } from "react";
import { useEscapeToDismiss } from "./useEscapeToDismiss";
import { CloseIcon } from "../shared/icons";
import { ICON_BUTTON, PANEL } from "../shared/theme";
import { createLogger } from "../../logger";

const log = createLogger("ui");

const Fallback = ({ onDismiss }: { onDismiss: () => void }) => {
  useEscapeToDismiss(onDismiss);
  return (
    <div className={PANEL} role="alert">
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs text-white/75">Something went wrong with this panel. Close it and try again</span>
        <button onClick={onDismiss} aria-label="Close (Esc)" className={ICON_BUTTON}>
          <CloseIcon className="size-3.5" />
        </button>
      </div>
    </div>
  );
};

type Props = { onDismiss: () => void; children: ReactNode };

// React catches a render error only in a class component. Without one, a panel that throws would
// unmount the whole overlay, toasts included, for the rest of the session.
// One toast that throws while rendering is dropped alone, instead of every toast after it.
export class ToastBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError = () => ({ failed: true });

  override componentDidCatch(error: Error, info: ErrorInfo) {
    log.error("a toast crashed while rendering", { error, componentStack: info.componentStack });
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export class PanelBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError = () => ({ failed: true });

  override componentDidCatch(error: Error, info: ErrorInfo) {
    log.error("a panel crashed while rendering", { error, componentStack: info.componentStack });
  }

  override render() {
    return this.state.failed ? <Fallback onDismiss={this.props.onDismiss} /> : this.props.children;
  }
}
