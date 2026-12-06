import { Result } from "neverthrow";
import inter from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline";
import { createLogger } from "../../logger";

const log = createLogger("ui");

// PureStream's font, the website's, so it looks the same everywhere: the system's own differs by platform (Linux's
// is often DejaVu, wide and blocky). Registered with the document under a name of its own, which the overlay's
// shadow root then uses (a shadow root can't load a font itself), from bytes bundled here, so no site's font policy
// (CSP font-src) can block it. Latin only; other scripts fall back to the system's font.
export const FONT_FAMILY = "PureStream Inter";

const register = Result.fromThrowable(() => {
  const bytes = Uint8Array.from(atob(inter.slice(inter.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  document.fonts.add(new FontFace(FONT_FAMILY, bytes, { weight: "100 900" }));
});

let registered = false;
// Once per document; if it fails, the system's font serves.
export const registerFont = () => {
  if (registered) return;
  registered = true;
  register().mapErr((cause) => log.warn("PureStream's font couldn't be registered, the system's serves", { cause }));
};
