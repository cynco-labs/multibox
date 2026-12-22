export const SETTINGS_TAB_IDS = ["general", "appearance", "github", "models", "sandboxes", "mcp", "git", "drive", "automations", "projects"] as const;

export type SettingsTab = (typeof SETTINGS_TAB_IDS)[number];

export const DEFAULT_SETTINGS_TAB: SettingsTab = "general";

export function isSettingsTab(value: unknown): value is SettingsTab {
  return SETTINGS_TAB_IDS.some((tab) => tab === value);
}
