import { api } from "@multibox/backend/convex/_generated/api";
import { Popover, PopoverContent, PopoverTrigger } from "@multibox/ui/components/popover";
import { ChevronDown, Sailboat } from "@multibox/ui/components/icons";
import { useQuery } from "convex/react";

import { ghostPickerClassName } from "#/components/new-thread/new-thread-canvas";

export function EnvironmentPicker() {
  const sail = useQuery(api.sailAccounts.status, {})?.connected === true;
  const name = sail ? "Sail" : "Boat";
  return (
    <Popover>
      <PopoverTrigger type="button" aria-label={`Sandbox: ${name}`} className={ghostPickerClassName}>
        <Sailboat className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
        <span className="truncate">{name}</span>
        <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" sideOffset={6} className="w-72 gap-0 p-1.5">
        <div className="px-2.5 py-1">
          <p className="text-[13px] text-foreground">{sail ? "Sail Research sandbox" : "Boat sandbox"}</p>
          <p className="text-[11px] text-muted-foreground">
            Every thread boots its own VM when you send a prompt.{sail ? " Change this in Settings, Sandboxes." : ""}
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
