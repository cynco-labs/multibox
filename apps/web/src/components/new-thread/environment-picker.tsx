import { api } from "@kael/backend/convex/_generated/api";
import {
  isApiKeyBackend,
  SANDBOX_BACKENDS,
  SANDBOX_PROVIDERS,
  type SandboxBackendName,
  usableSandboxBackend,
} from "@kael/shared/sandbox-backends";
import { Popover, PopoverContent, PopoverTrigger } from "@kael/ui/components/popover";
import { Check, ChevronDown, Plus } from "@kael/ui/components/icons";
import { cn } from "@kael/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useConvexAuth, useQuery } from "convex/react";
import { useState } from "react";

import { SandboxProviderTile } from "#/components/icons/sandbox-provider-logo";
import { ghostPickerClassName } from "#/components/new-thread/new-thread-canvas";
import { useUserPreferences } from "#/lib/user-preferences";

export function useSandboxBackendChoice() {
  const { isAuthenticated } = useConvexAuth();
  const keys = useQuery(api.sandboxKeys.status, isAuthenticated ? {} : "skip");
  const boat = useQuery(api.boatAccounts.status, isAuthenticated ? {} : "skip");
  const { preferences } = useUserPreferences();
  const [choice, setChoice] = useState<SandboxBackendName>();
  const loaded = keys !== undefined && boat !== undefined;
  const options = loaded
    ? SANDBOX_BACKENDS.filter((backend) => isApiKeyBackend(backend) ? keys[backend].connected : boat.connected)
    : [];
  const backend = usableSandboxBackend(choice ?? preferences.sandboxBackend, options);
  const issue = loaded && options.length === 0 ? "missing-sandbox" as const : undefined;
  return { backend, options, choose: setChoice, issue };
}

export function EnvironmentPicker({
  backend,
  options,
  issue,
  onChange,
}: {
  backend: SandboxBackendName;
  options: readonly SandboxBackendName[];
  issue: "missing-sandbox" | undefined;
  onChange: (backend: SandboxBackendName) => void;
}) {
  const [open, setOpen] = useState(false);
  const name = SANDBOX_PROVIDERS[backend].label;
  if (issue) {
    return (
      <Link to="/settings/$section" params={{ section: "sandboxes" }} className={ghostPickerClassName}>
        <Plus className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">Connect a sandbox</span>
      </Link>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger type="button" aria-label={`Sandbox: ${name}`} className={ghostPickerClassName}>
        <SandboxProviderTile backend={backend} size="xs" />
        <span className="truncate">{name}</span>
        <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" sideOffset={6} className="w-72 gap-0 p-1.5">
        <div role="listbox" aria-label="Sandbox" className="flex flex-col">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              role="option"
              aria-selected={option === backend}
              onClick={() => {
                onChange(option);
                setOpen(false);
              }}
              className={cn(
                "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05]",
                option === backend && "bg-foreground/[0.04]",
              )}
            >
              <SandboxProviderTile backend={option} size="md" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] text-foreground">{SANDBOX_PROVIDERS[option].label}</span>
                <span className="block text-[11px] text-muted-foreground">{SANDBOX_PROVIDERS[option].summary}</span>
              </span>
              {option === backend ? <Check className="size-3.5 shrink-0 text-foreground/80" aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
        <p className="mt-1 border-t border-border/60 px-2.5 pt-2 pb-1 text-[11px] text-muted-foreground">
          Each thread boots its own machine.{" "}
          <Link to="/settings/$section" params={{ section: "sandboxes" }} className="text-foreground/80 underline-offset-4 hover:underline">
            Connect more providers
          </Link>
        </p>
      </PopoverContent>
    </Popover>
  );
}
