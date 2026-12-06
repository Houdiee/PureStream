import { createContext } from "react";

// Where menus, dropdowns and tooltips render. Over the player, the shadow root's container:
// document.body is outside our styles and outside a fullscreen player. Unset in the popup.
export const PortalContainer = createContext<HTMLElement | undefined>(undefined);
