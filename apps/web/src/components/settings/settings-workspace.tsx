import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@kael/ui/components/dialog";
import { cn } from "@kael/ui/lib/utils";
import { useAuth } from "@workos/authkit-tanstack-react-start/client";
import {
  ArrowLeft,
  Chain,
  Contrast,
  Drive,
  Folder,
  GitBranch,
  GitHub,
  Sailboat,
  Search,
  Sliders,
  Sparkle,
  type IconComponent,
} from "@kael/ui/components/icons";
import { useState } from "react";

import { BloodScreen } from "#/blood/blood-screen";
import { WorkOSUserButton } from "#/components/auth/workos-user-button";
import { SettingsGithub } from "#/components/settings/settings-github";

import { SettingsAppearance } from "./settings-appearance";
import { SettingsDrive } from "./settings-drive";
import { SettingsGeneral } from "./settings-general";
import { DEFAULT_SETTINGS_TAB, type SettingsTab } from "./settings-tab";
import { SettingsMcp } from "./settings-mcp";
import { SettingsModels } from "./settings-models";
import { SettingsProject } from "./settings-project";
import { SettingsSandboxes } from "./settings-sandboxes";

interface SettingsTabDefinition {
  id: SettingsTab;
  label: string;
  group: string;
  description: string;
  keywords: string;
  icon: IconComponent;
}

const SETTINGS_TABS = [
  {
    id: "general",
    label: "General",
    group: "Account",
    description: "Interface, input, and your account.",
    keywords: "notifications alerts interface sidebar pages scroll input enter keyboard steer queue interrupt newline account sign out profile delete account",
    icon: Sliders,
  },
  {
    id: "appearance",
    label: "Appearance",
    group: "Account",
    description: "How Kael looks on this device. Wallpapers follow your account.",
    keywords: "theme dark light system mode palette color colors accent background wallpaper image gif dither blur chat text font size code diff split unified color blind markdown preview hidden tests generated",
    icon: Contrast,
  },
  {
    id: "github",
    label: "GitHub",
    group: "Account",
    description: "The GitHub account the agent works as, and the repositories it can reach.",
    keywords: "github connect disconnect reconnect sign in account app install repositories repos access push pull requests",
    icon: GitHub,
  },
  {
    id: "models",
    label: "Models",
    group: "Agents",
    description: "Choose how the agent accesses models.",
    keywords: "claude gpt chatgpt plan subscription anthropic openai api key model provider",
    icon: Sparkle,
  },
  {
    id: "sandboxes",
    label: "Sandboxes",
    group: "Agents",
    description: "The accounts your sandboxes run on, and when idle machines are deleted.",
    keywords: "boat e2b daytona freestyle sail sailbox boxcompute bruny provider default sandbox account connect sign in api key bring your own cleanup delete unused days merged",
    icon: Sailboat,
  },
  {
    id: "mcp",
    label: "MCP servers",
    group: "Agents",
    description: "Outside tools Kael’s agent can use in your threads.",
    keywords: "mcp model context protocol server servers tools integrations connect oauth token header linear sentry",
    icon: Chain,
  },
  {
    id: "git",
    label: "Git",
    group: "Agents",
    description: "How agents write commits and pull requests, and name branches.",
    keywords: "git commit commits pull request pr conventional commits branch branches naming prefix kael semantic custom instructions",
    icon: GitBranch,
  },
  {
    id: "drive",
    label: "Drive",
    group: "Agents",
    description: "Instructions, skills, and files every thread in a scope can use, outside Git.",
    keywords: "drive storage files skills instructions agents.md upload history",
    icon: Drive,
  },
  {
    id: "projects",
    label: "Projects",
    group: "Workspace",
    description: "Your repositories, their defaults for new threads, and their environment variables.",
    keywords: "repositories sandboxes overview project settings environment variables env secrets model reasoning subagents defaults",
    icon: Folder,
  },
] as const satisfies readonly SettingsTabDefinition[];

const SETTINGS_GROUPS = ["Account", "Agents", "Workspace"] as const;

export function SettingsDialog({
  activeTab,
  onSelect,
  onClose,
}: {
  activeTab: SettingsTab | undefined;
  onSelect: (tab: SettingsTab) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [shownTab, setShownTab] = useState<SettingsTab>(activeTab ?? DEFAULT_SETTINGS_TAB);
  if (activeTab && activeTab !== shownTab) setShownTab(activeTab);
  if (!activeTab && search) setSearch("");
  const tab = SETTINGS_TABS.find((item) => item.id === shownTab) ?? SETTINGS_TABS[0];
  const query = search.trim().toLowerCase();
  const visibleTabs = SETTINGS_TABS.filter(
    (item) => !query || `${item.label} ${item.description} ${item.keywords}`.toLowerCase().includes(query),
  );

  return (
    <Dialog open={Boolean(activeTab)} onOpenChange={(open) => (!open ? onClose() : null)}>
      <DialogContent
        showCloseButton={false}
        className="flex h-dvh w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-background p-0 sm:max-w-none md:h-[calc(100dvh-1rem)] md:w-[calc(100vw-1rem)] md:flex-row md:rounded-xl md:border"
      >
        <nav
          aria-label="Settings sections"
          className="flex shrink-0 flex-col gap-3 border-b border-border/70 bg-sidebar p-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] md:w-60 md:pt-2.5 md:border-r md:border-b-0"
        >
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 items-center gap-2 rounded-md px-2 text-[15px] font-medium text-foreground/90 md:h-8 md:text-[13px] outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05]"
          >
            <ArrowLeft className="size-4 text-muted-foreground" aria-hidden="true" />
            Settings
          </button>

          <label className="flex h-10 items-center gap-2 rounded-lg border md:h-8 md:rounded-md border-border/70 bg-background/50 px-2.5 text-muted-foreground focus-within:border-foreground/25">
            <Search className="size-3.5 shrink-0" aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search settings"
              aria-label="Search settings"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
            />
          </label>

          <div className="surface-tabs-scroll -mx-2.5 flex gap-1 overflow-x-auto px-2.5 md:mx-0 md:flex-col md:gap-4 md:overflow-visible md:px-0">
            {SETTINGS_GROUPS.map((group) => {
              const items = visibleTabs.filter((item) => item.group === group);
              if (items.length === 0) return null;
              return (
                <div key={group} className="flex gap-1 md:flex-col md:gap-px">
                  <p className="hidden px-2 pb-1 text-[11.5px] font-medium text-muted-foreground/80 md:block">
                    {group}
                  </p>
                  {items.map((item) => {
                    const Icon = item.icon;
                    const isActive = item.id === tab.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={isActive ? "page" : undefined}
                        onClick={() => onSelect(item.id)}
                        className={cn(
                          "flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted-foreground md:h-8 md:rounded-md md:px-2 outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
                          isActive && "bg-foreground/[0.08] text-foreground hover:bg-foreground/[0.08]",
                        )}
                      >
                        <Icon className="size-4 shrink-0" aria-hidden="true" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              );
            })}
            {visibleTabs.length === 0 ? (
              <p className="px-2 py-1.5 text-[13px] text-muted-foreground">No matching settings</p>
            ) : null}
          </div>

          <SettingsAccountFooter onSelect={onSelect} />
        </nav>

        <div className="minimal-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[44rem] flex-col gap-8 px-5 py-8 sm:px-8 md:py-14">
            <header>
              <DialogTitle className="text-xl font-medium tracking-tight text-foreground">{tab.label}</DialogTitle>
              <DialogDescription className="mt-1 text-[13px]">{tab.description}</DialogDescription>
            </header>
            <SettingsPanel activeTab={tab.id} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SettingsAccountFooter({ onSelect }: { onSelect: (tab: SettingsTab) => void }) {
  const { user } = useAuth();
  const displayName = [user?.firstName, user?.lastName].filter(Boolean).join(" ");

  return (
    <div className="mt-auto hidden min-w-0 items-center gap-2 border-t border-border/60 pt-2.5 md:flex">
      <WorkOSUserButton className="size-8 shrink-0" onOpenSettings={onSelect} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-foreground/90">{displayName || "Account"}</span>
        {user?.email ? <span className="block truncate text-[11.5px] text-muted-foreground">{user.email}</span> : null}
      </span>
    </div>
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
