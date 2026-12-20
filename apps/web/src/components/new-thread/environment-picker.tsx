import { api } from "@multibox/backend/convex/_generated/api";
import {
  API_KEY_BACKENDS,
  DEFAULT_SANDBOX_BACKEND,
  SANDBOX_BACKEND_LABELS,
  type SandboxBackendName,
} from "@multibox/shared/sandbox-backends";
import { Popover, PopoverContent, PopoverTrigger } from "@multibox/ui/components/popover";
import { Check, ChevronDown } from "@multibox/ui/components/icons";
import { cn } from "@multibox/ui/lib/utils";
import { useConvexAuth, useQuery } from "convex/react";
import { useState } from "react";

import { SandboxProviderTile } from "#/components/icons/sandbox-provider-logo";
import { ghostPickerClassName } from "#/components/new-thread/new-thread-canvas";
import { useUserPreferences } from "#/lib/user-preferences";

const DESCRIPTIONS: Record<SandboxBackendName, string> = {
  boat: "Desktop, browser, terminal and previews",
  sail: "Desktop and terminal, forks and snapshots",
  boxcompute: "Persistent disk, no desktop or forks",
  bruny: "Pauses when idle, no desktop or forks",
};

export function useSandboxBackendChoice() {
  const { isAuthenticated } = useConvexAuth();
  const keys = useQuery(api.sandboxKeys.status, isAuthenticated ? {} : "skip");
  const { preferences } = useUserPreferences();
  const [choice, setChoice] = useState<SandboxBackendName>();
  const options: SandboxBackendName[] = [DEFAULT_SANDBOX_BACKEND, ...API_KEY_BACKENDS.filter((backend) => keys?.[backend].connected)];
  const preferred = options.includes(preferences.sandboxBackend) ? preferences.sandboxBackend : DEFAULT_SANDBOX_BACKEND;
  const backend = choice && options.includes(choice) ? choice : preferred;
  return { backend, options, choose: setChoice };
}

export function EnvironmentPicker({
  backend,
  options,
  onChange,
}: {
  backend: SandboxBackendName;
  options: readonly SandboxBackendName[];
  onChange: (backend: SandboxBackendName) => void;
}) {
  const [open, setOpen] = useState(false);
  const name = SANDBOX_BACKEND_LABELS[backend];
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
                <span className="block text-[13px] text-foreground">{SANDBOX_BACKEND_LABELS[option]}</span>
                <span className="block text-[11px] text-muted-foreground">{DESCRIPTIONS[option]}</span>
              </span>
              {option === backend ? <Check className="size-3.5 shrink-0 text-foreground/80" aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
        <p className="mt-1 border-t border-border/60 px-2.5 pt-2 pb-1 text-[11px] text-muted-foreground">
          Each thread boots its own machine. Connect more providers in Settings, Sandboxes.
        </p>
      </PopoverContent>
    </Popover>
  );
}
