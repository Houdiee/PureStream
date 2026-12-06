import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";
import { PLATFORM_MATCHES } from "./src/platforms";
import { API_URLS, SITE_URLS } from "./src/urls";

export default defineConfig({
  srcDir: "src",
  modules: ["@wxt-dev/module-react"],

  vite: () => ({
    plugins: [tailwindcss()],
  }),

  manifest: ({ browser, mode }) => ({
    name: "PureStream",
    homepage_url: SITE_URLS.release,
    // offscreen: the theme page, which tells Chromium's background the browser's theme (src/theme-icon.ts).
    permissions: ["storage", "scripting", ...(browser === "firefox" ? [] : ["offscreen"])],
    // The API the build talks to (src/api/url.ts picks the same way).
    host_permissions: [`${mode === "development" ? API_URLS.dev : API_URLS.release}*`, ...PLATFORM_MATCHES],
    ...(browser === "firefox" && {
      // The toolbar icon by theme: Firefox's `light` is the icon for a dark theme.
      browser_action: { theme_icons: [16, 32].map((size) => ({ light: `icon/white/${size}.png`, dark: `icon/${size}.png`, size })) },
      browser_specific_settings: {
        gecko: {
          id: "purestream@purestream.ext",
          // Firefox's own install prompt asks consent for what's sent (addons.mozilla.org won't sign a new
          // extension without it): the title playing and the scenes shared. 140 is the first with that prompt;
          // older ones would need consent built into the extension.
          data_collection_permissions: { required: ["browsingActivity", "websiteContent"] },
          strict_min_version: "140.0",
        },
      },
    }),
  }),

  // Dev and build write the same folder, the one loaded by hand in the dev Chrome.
  outDirTemplate: "{{browser}}-mv{{manifestVersion}}",

  // WXT re-resolves its config on every change and, without a fixed port, picks a new one while its own
  // server holds 3000: the rebuilt background then can't reach it, and pages lose the content script (live).
  dev: { server: { port: 3000, strictPort: true } },

  webExt: {
    // Chrome is opened by `pnpm run chrome` instead: the launcher loads the extension over a debugging pipe
    // and adds test-only flags, so it doesn't run as a viewer's Chrome does.
    disabled: !process.argv.includes("firefox"),
    firefoxProfile: ".browser-data/firefox",
    keepProfileChanges: true,
  },
});
