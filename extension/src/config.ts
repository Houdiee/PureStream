import { createStore, useStore } from "./store";
import { storage } from "@wxt-dev/storage";
import type { Severity } from "./model";
import { getItem, setItem } from "./io";
import { createLogger } from "./logger";

const log = createLogger("config");

export type FilterAction = "Nothing" | "Blur" | "Blackout" | "Skip";

export type SeveritySetting = { action: FilterAction; mute: boolean };

export type Config = {
  // Off: PureStream does nothing on any tab until it's turned on again.
  enabled: boolean;
  severities: Record<Severity, SeveritySetting>;
  // The question after a scene, and the skip question. Only in settings, not on the questions, so turning one off is
  // never a reflexive tap.
  promptsEnabled: boolean;
  skipPromptsEnabled: boolean;
  // Off = only the viewer's own reports apply.
  communityReportsEnabled: boolean;
};

const defaultConfig: Config = {
  enabled: true,
  severities: {
    1: { action: "Skip", mute: false },
    2: { action: "Skip", mute: false },
    3: { action: "Skip", mute: false },
  },
  promptsEnabled: true,
  skipPromptsEnabled: true,
  communityReportsEnabled: true,
};

const CONFIG_KEY = "sync:config";

type StoredConfig = Partial<Omit<Config, "severities">> & { severities?: Partial<Record<Severity, Partial<SeveritySetting>>> };

// Per field and per severity, so a field missing from storage gets its default.
const withDefaults = (stored: StoredConfig | null): Config => {
  const severity = (s: Severity) => ({ ...defaultConfig.severities[s], ...stored?.severities?.[s] });
  return {
    ...defaultConfig,
    ...stored,
    // 1.0.0 had one switch for both questions.
    skipPromptsEnabled: stored?.skipPromptsEnabled ?? stored?.promptsEnabled ?? true,
    severities: { 1: severity(1), 2: severity(2), 3: severity(3) },
  };
};

// Unreadable storage falls back to the defaults, which filter the most.
const loadConfig = (): Promise<Config> => getItem<StoredConfig>(CONFIG_KEY).map(withDefaults).unwrapOr(defaultConfig);

const saveConfig = (config: Config) => setItem(CONFIG_KEY, config);

const watchConfig = (cb: (config: Config) => void) => storage.watch<StoredConfig>(CONFIG_KEY, (stored) => cb(withDefaults(stored)));

// The live config, one per context: loaded once; in a tab, then kept current by its one watcher.
const live = createStore<Config>(defaultConfig);

let loading: Promise<void> | undefined;
export const loadLiveConfig = () => (loading ??= loadConfig().then(live.set));

export const trackConfig = async () => {
  await loadLiveConfig();
  watchConfig(live.set);
};

// Whether the last change to the settings couldn't be saved, for the popup to say so.
const saveFailed = createStore(false);
export const useSaveFailed = () => useStore(saveFailed);

// Replaced at once, so everything reading it sees the change, then saved. A failed save (the browser's sync quota,
// say) leaves the tabs on the old settings, so the change is put back: the popup never shows a setting that isn't
// in force (one that would filter less could let content play).
export const updateConfig = (change: (prev: Config) => Config) => {
  const prev = live.get();
  const next = change(prev);
  live.set(next);
  void saveConfig(next).match(
    () => saveFailed.set(false),
    (cause) => {
      log.error("saving the settings failed", { cause });
      if (live.get() === next) live.set(prev);
      saveFailed.set(true);
    },
  );
};

// The config right now: read it when it's needed, never keep it.
export const currentConfig = live.get;
export const onConfigChange = live.subscribe;
export const useLiveConfig = () => useStore(live);
