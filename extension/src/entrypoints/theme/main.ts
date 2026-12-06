import { sendMessage } from "../../io";
import { createLogger } from "../../logger";
import { THEME_CHANGED } from "../../messaging";

const log = createLogger("theme");
const dark = matchMedia("(prefers-color-scheme: dark)");

const report = (isDark: boolean) =>
  void sendMessage({ type: THEME_CHANGED, dark: isDark }).mapErr((cause) => log.warn("theme not reported", { cause }));

// Read once a second, not on the query's change event: this page never draws, and the browser delivers that event
// only as a page draws (checked in the dev Chrome: `matches` turned, no event came).
let reported = dark.matches;
report(reported);
setInterval(() => {
  if (dark.matches === reported) return;
  reported = dark.matches;
  report(reported);
}, 1_000);
