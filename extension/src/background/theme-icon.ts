import { ResultAsync } from "neverthrow";
import { createLogger } from "../logger";

const log = createLogger("theme");

// The toolbar icon follows the browser's theme: the black mark on a light one, the white on a dark one. Firefox does
// it from the manifest (`theme_icons`, wxt.config.ts). Chromium has no such key yet, and its background can't read the
// theme, so a hidden page (`entrypoints/theme`, an offscreen document, which may read prefers-color-scheme) reports
// it at the browser's start and on every change, and the background sets the icon. The manifest's icons are black.
export const THEME_PAGE = "theme.html";

const SIZES = [16, 32, 48, 96, 128];
const iconSet = (folder: string) => Object.fromEntries(SIZES.map((size) => [size, `/icon/${folder}${size}.png`]));
const BLACK = iconSet("");
const WHITE = iconSet("white/");

const setIcon = ResultAsync.fromThrowable((path: Record<string, string>) => browser.action.setIcon({ path }));
const themePageOpen = ResultAsync.fromThrowable(() =>
  browser.runtime.getContexts({ contextTypes: [browser.runtime.ContextType.OFFSCREEN_DOCUMENT] }).then((pages) => pages.length > 0),
);
const openThemePage = ResultAsync.fromThrowable(() =>
  browser.offscreen.createDocument({
    url: THEME_PAGE,
    reasons: [browser.offscreen.Reason.MATCH_MEDIA],
    justification: "Shows the toolbar icon that suits the browser's light or dark theme",
  }),
);

export const showThemeIcon = (dark: boolean) =>
  setIcon(dark ? WHITE : BLACK).match(
    () => log.info("toolbar icon", { theme: dark ? "dark" : "light" }),
    (cause) => log.warn("toolbar icon couldn't be set", { cause }),
  );

// At every start of the background (the browser's start, an install or update, the extension switched back on): the
// page stays open for the browser's session, so a theme change shows at once.
export const watchTheme = () =>
  themePageOpen()
    .andThen((open) => (open ? ResultAsync.fromSafePromise(Promise.resolve()) : openThemePage()))
    .mapErr((cause) => log.warn("theme page couldn't be opened; the icon stays black", { cause }));
