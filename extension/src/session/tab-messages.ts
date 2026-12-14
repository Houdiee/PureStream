import type { Platform } from "../platforms/platform";
import { openReportPanel, openSceneManager } from "../ui/overlay/panels";
import { FORGET_SCENES, GET_STATUS, OPEN_REPORT_PANEL, OPEN_SCENE_MANAGER, replying, type TabMessage } from "../messaging";
import type { Session } from "./session";

// What the popup asks of this tab (TabMessage): open a panel, or the session's status; and the background, to drop
// the scenes as the viewer's data is deleted.
export const listenForTabMessages = (session: Session, platform: Platform) => {
  browser.runtime.onMessage.addListener(
    replying((msg: TabMessage) => {
      switch (msg.type) {
        case OPEN_REPORT_PANEL: {
          const scenes = session.activeScenes();
          if (scenes) openReportPanel({ platform, scenes });
          return;
        }
        case OPEN_SCENE_MANAGER: {
          const scenes = session.activeScenes();
          if (scenes) openSceneManager({ platform, scenes });
          return;
        }
        case GET_STATUS:
          return session.getStatus();
        case FORGET_SCENES: {
          // Unsaved, then started afresh: the next check reads the title and fetches its scenes again.
          session.activeScenes()?.discard();
          if (session.state.phase !== "off") session.teardown();
          return true;
        }
      }
    }),
  );
};
