import { Toast } from "@base-ui/react";
import { toastManager } from "../../toast";
import { ToastViewport } from "./Toast";
import { SceneManager } from "./SceneManager";
import { PortalContainer } from "../shared/portal";
import { ReportPanel } from "./ReportPanel";
import { closePanel, openSceneManager, usePanel } from "./panels";
import { PanelBoundary } from "./PanelBoundary";

// Everything over the player: the toasts and the open panel.
export const Overlay = ({ container }: { container: HTMLElement }) => {
  const panel = usePanel();

  return (
    <PortalContainer value={container}>
      <Toast.Provider toastManager={toastManager}>
        <Toast.Portal container={container}>
          <ToastViewport besidePanel={!!panel} />
        </Toast.Portal>
        {panel && (
          // Keyed by the panel, so opening one again starts afresh.
          <PanelBoundary key={panel.id} onDismiss={closePanel}>
            {panel.kind === "reportPanel" ? (
              <ReportPanel
                {...panel.props}
                onBack={
                  panel.props.fromScenes
                    ? () => openSceneManager({ platform: panel.props.platform, scenes: panel.props.scenes })
                    : undefined
                }
                onDismiss={closePanel}
              />
            ) : (
              <SceneManager {...panel.props} onDismiss={closePanel} />
            )}
          </PanelBoundary>
        )}
      </Toast.Provider>
    </PortalContainer>
  );
};
