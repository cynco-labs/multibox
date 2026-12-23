import { Dialog, DialogContent } from "@kael/ui/components/dialog";
import { useAuth } from "@workos/authkit-tanstack-react-start/client";
import { useMemo, useState } from "react";

import { BloodScreen } from "#/blood/blood-screen";
import { WorkOSUserButton } from "#/components/auth/workos-user-button";
import { SettingsGithub } from "#/components/settings/settings-github";

import { SettingsAppearance } from "./settings-appearance";
import { SettingsDrive } from "./settings-drive";
import { SettingsGeneral } from "./settings-general";
import { DEFAULT_SETTINGS_TAB, isSettingsTab, type SettingsTab } from "./settings-tab";
import { SettingsMcp } from "./settings-mcp";
import { SettingsModels } from "./settings-models";
import { SettingsProject } from "./settings-project";
import { SettingsSandboxes } from "./settings-sandboxes";

export function SettingsDialog({
  activeTab,
  onSelect,
  onClose,
}: {
  activeTab: SettingsTab | undefined;
  onSelect: (tab: SettingsTab) => void;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const [shownTab, setShownTab] = useState<SettingsTab>(activeTab ?? DEFAULT_SETTINGS_TAB);
  if (activeTab && activeTab !== shownTab) setShownTab(activeTab);

  const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ");
  const email = user?.email ?? "";
  const facts = useMemo(() => ({ tab: shownTab, account: { name, email } }), [email, name, shownTab]);
  const asks = {
    select: (tab: string) => {
      if (isSettingsTab(tab)) onSelect(tab);
    },
    close: onClose,
  };
  const parts = {
    account: <WorkOSUserButton className="size-8 shrink-0" onOpenSettings={onSelect} />,
    panel: <SettingsPanel activeTab={shownTab} />,
  };

  return (
    <Dialog open={Boolean(activeTab)} onOpenChange={(open) => (!open ? onClose() : null)}>
      <DialogContent
        showCloseButton={false}
        aria-labelledby="settings-title"
        aria-describedby="settings-about"
        className="flex h-dvh w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-background p-0 sm:max-w-none md:h-[calc(100dvh-1rem)] md:w-[calc(100vw-1rem)] md:flex-row md:rounded-xl md:border"
      >
        <BloodScreen name="settings.window" facts={facts} asks={asks} parts={parts} />
      </DialogContent>
    </Dialog>
  );
}

function SettingsPanel({ activeTab }: { activeTab: SettingsTab }) {
  if (activeTab === "general") return <SettingsGeneral />;
  if (activeTab === "appearance") return <SettingsAppearance />;
  if (activeTab === "github") return <SettingsGithub />;
  if (activeTab === "projects") return <ProjectSettings />;
  if (activeTab === "models") return <SettingsModels />;
  if (activeTab === "sandboxes") return <SettingsSandboxes />;
  if (activeTab === "mcp") return <SettingsMcp />;
  if (activeTab === "git") return <BloodScreen name="settings.git" />;
  return <SettingsDrive />;
}

function ProjectSettings() {
  const [projectId, setProjectId] = useState<string>();
  if (projectId) return <SettingsProject projectId={projectId} onBack={() => setProjectId(undefined)} />;
  return <BloodScreen name="settings.projects" asks={{ openProject: setProjectId }} />;
}
