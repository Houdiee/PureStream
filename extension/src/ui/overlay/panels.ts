import { createStore, useStore } from "../../store";
import type { Platform } from "../../platforms/platform";
import type { SceneStore } from "../../scenes/scene-store";

// `fromScenes`: opened from the scene manager, so closing it goes back there. `start`: already marked (Alt+R).
export type ReportPanelProps = { platform: Platform; scenes: SceneStore; fromScenes?: boolean; start?: number };

// `edit`: open with a scene's editor open, by its key (a toast's "Adjust").
export type SceneManagerProps = { platform: Platform; scenes: SceneStore; edit?: string };

// The one panel shown over the player, opened from plain .ts code and rendered by Overlay.
type Panel = { kind: "reportPanel"; id: number; props: ReportPanelProps } | { kind: "sceneManager"; id: number; props: SceneManagerProps };

// The open panel, or null; opening one replaces the current one.
const panel = createStore<Panel | null>(null);
let nextId = 0;

export const openReportPanel = (props: ReportPanelProps) => panel.set({ kind: "reportPanel", id: nextId++, props });

export const openSceneManager = (props: SceneManagerProps) => panel.set({ kind: "sceneManager", id: nextId++, props });

export const closePanel = () => panel.set(null);

// Alt+M: opens the scene manager, or closes it when it's open.
export const toggleSceneManager = (props: SceneManagerProps) =>
  panel.get()?.kind === "sceneManager" ? closePanel() : openSceneManager(props);

export const usePanel = () => useStore(panel);

// The open panel, and the mark on its element in the page, for the live tests' probe.
export const currentPanel = () => panel.get();
export const PANEL_MARK = "data-purestream-panel";

// On a panel's mouse down: a click on one of its buttons doesn't move the focus to it, so the player's own keys (Space,
// the arrows) still reach it, never pressing the button again. Typing fields still take the focus.
export const keepFocusOnClick = (e: React.MouseEvent) => {
  if (e.target instanceof Element && e.target.closest("button, [role='switch']")) e.preventDefault();
};
