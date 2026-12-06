import type { ContentScriptContext } from "wxt/utils/content-script-context";
import type { Platform } from "../../platforms/platform";
import type { Session } from "../../session/session";
import { currentConfig, onConfigChange, trackConfig } from "../../config";
import { monitorVideo } from "../../session/video-monitor";
import { createSessionController } from "../../session/controller";
import { listenForTabMessages } from "../../session/tab-messages";
import { listenForShortcuts } from "../../ui/overlay/shortcuts";
import { filteringConfigChanged, stopFiltering } from "../../playback/filtering";

// PureStream on a supported site's page: also what the simulated page (tests/page/) runs.
export const startContent = async ({ ctx, platform, session }: { ctx: ContentScriptContext; platform: Platform; session: Session }) => {
  listenForTabMessages(session, platform);
  listenForShortcuts(ctx, session, platform);
  ctx.addEventListener(window, "pagehide", () => session.activeScenes()?.flush());

  await trackConfig();
  onConfigChange(filteringConfigChanged);

  const { onVideo, onLost } = createSessionController({ ctx, platform, session });
  const monitor = monitorVideo({
    platform,
    onVideo,
    onLost,
    settled: () => ["active", "failed", "off"].includes(session.state.phase),
    enabled: () => currentConfig().enabled,
  });
  // Turned off, everything PureStream shows and does goes at once (the session ends); back on, it starts again.
  let enabled = currentConfig().enabled;
  onConfigChange(() => {
    if (currentConfig().enabled === enabled) return;
    enabled = currentConfig().enabled;
    monitor.recheck();
  });
  // An extension reload orphans this script and removes its UI: it stops everything else too (its listeners added
  // through ctx go by themselves).
  ctx.onInvalidated(() => {
    monitor.stop();
    stopFiltering();
    session.teardown();
  });
};
