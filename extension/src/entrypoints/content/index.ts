import "~/assets/style.css";

import { getPlatform, PLATFORM_MATCHES } from "../../platforms";
import { listenForPlatformTests } from "../../dev/probe";
import { createSession } from "../../session/session";
import { createLogger } from "../../logger";
import { startContent } from "./start";

const log = createLogger("content");

export default defineContentScript({
  matches: PLATFORM_MATCHES,
  cssInjectionMode: "ui",
  async main(ctx) {
    const platformResult = getPlatform(window.location.href);
    if (platformResult.isErr()) {
      log.error("unsupported platform, not attaching", platformResult.error);
      return;
    }
    const session = createSession();
    if (import.meta.env.DEV) listenForPlatformTests(platformResult.value, session);
    await startContent({ ctx, platform: platformResult.value, session });
  },
});
