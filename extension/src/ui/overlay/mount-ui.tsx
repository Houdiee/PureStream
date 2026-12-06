import type { ContentScriptContext } from "wxt/utils/content-script-context";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { Overlay } from "./Overlay";
import { registerFont } from "../shared/font";

type MountedUi = Awaited<ReturnType<typeof createShadowRootUi<Root>>>;
let current: MountedUi | null = null;

// The top layer draws above everything else and makes the rest of the page inert: a fullscreen player, or one
// in a modal dialog (live: Apple TV's), holds the overlay.
const getAnchor = () => document.fullscreenElement ?? document.querySelector("dialog:modal") ?? document.body;

// Moved rather than remounted, so React state (open panels, visible toasts) survives. append()
// also re-attaches the host if the player removed its fullscreen element with it inside.
document.addEventListener("fullscreenchange", () => {
  if (!current) return;
  getAnchor().append(current.shadowHost);
});

// A click on the overlay is taken at the window, kept from the page, and handed to the overlay again from inside its
// shadow root, where nothing outside it can stop it. A page can stop clicks on their way down (live: Netflix stops
// every click while its pause ad shows, so the overlay took presses but no clicks), and a click on the overlay is
// never the page's to act on.
window.addEventListener(
  "click",
  (e) => {
    const host = current?.shadowHost;
    const [target] = e.composedPath();
    if (!host || !(target instanceof Element) || target === host || !e.composedPath().includes(host)) return;
    e.stopImmediatePropagation();
    target.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        composed: false,
        detail: e.detail,
        clientX: e.clientX,
        clientY: e.clientY,
        screenX: e.screenX,
        screenY: e.screenY,
        button: e.button,
        buttons: e.buttons,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
      }),
    );
  },
  true,
);

export const mountUi = async (ctx: ContentScriptContext) => {
  registerFont();
  const ui = await createShadowRootUi<Root>(ctx, {
    name: "purestream-ui",
    position: "overlay",
    anchor: getAnchor,
    append: "last",
    onMount: (container) => {
      // Mounted straight into the shadow root (no html or body there since WXT 0.21), whose host WXT resets:
      // the text styles Tailwind gives html go on the container, or the overlay falls back to a serif.
      container.classList.add("font-sans", "leading-normal");
      const root = createRoot(container);
      root.render(
        <React.StrictMode>
          <Overlay container={container} />
        </React.StrictMode>,
      );
      return root;
    },
    onRemove: (root) => root?.unmount(),
  });
  ui.mount();
  current?.remove();
  current = ui;
};

export const unmountUi = () => {
  current?.remove();
  current = null;
};
