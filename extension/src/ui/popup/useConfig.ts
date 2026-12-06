import { useEffect, useState } from "react";
import { type Config, type FilterAction, loadLiveConfig, type SeveritySetting, updateConfig, useLiveConfig } from "../../config";
import type { Severity } from "../../model";

const changeSeverity = (severity: Severity, change: (prev: SeveritySetting) => SeveritySetting) =>
  updateConfig((prev): Config => ({ ...prev, severities: { ...prev.severities, [severity]: change(prev.severities[severity]) } }));

export const setAction = (severity: Severity, action: FilterAction) => changeSeverity(severity, (prev) => ({ ...prev, action }));
export const toggleMute = (severity: Severity) => changeSeverity(severity, (prev) => ({ ...prev, mute: !prev.mute }));
export const toggleEnabled = () => updateConfig((prev) => ({ ...prev, enabled: !prev.enabled }));
export const togglePrompts = () => updateConfig((prev) => ({ ...prev, promptsEnabled: !prev.promptsEnabled }));
export const toggleSkipPrompts = () => updateConfig((prev) => ({ ...prev, skipPromptsEnabled: !prev.skipPromptsEnabled }));
export const toggleCommunityReports = () => updateConfig((prev) => ({ ...prev, communityReportsEnabled: !prev.communityReportsEnabled }));

// The popup's config: the live one, null until loaded (the popup shows its settings once it isn't).
export const useConfig = () => {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => void loadLiveConfig().then(() => setLoaded(true)), []);
  const config = useLiveConfig();
  return loaded ? config : null;
};
