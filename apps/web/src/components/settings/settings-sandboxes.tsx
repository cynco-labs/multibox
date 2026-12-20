import type { api } from "@multibox/backend/convex/_generated/api";
import type { SandboxRetentionDays } from "@multibox/backend/convex/lib/userPreferences";
import {
  type ApiKeyBackend,
  DEFAULT_SANDBOX_BACKEND,
  isApiKeyBackend,
  SANDBOX_BACKEND_LABELS,
  SANDBOX_BACKENDS,
  type SandboxBackendName,
} from "@multibox/shared/sandbox-backends";
import { Button } from "@multibox/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multibox/ui/components/dropdown-menu";
import { ArrowUpRight, Key, Loader, LogOut, MoreHorizontal, Star, Trash } from "@multibox/ui/components/icons";
import { Input } from "@multibox/ui/components/input";
import { cn } from "@multibox/ui/lib/utils";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { useState, type FormEvent, type ReactNode } from "react";

import { SandboxProviderTile } from "#/components/icons/sandbox-provider-logo";
import { SettingsRow, SettingsSection } from "#/components/settings/settings-section";
import { SettingsSelect } from "#/components/settings/settings-select";
import { useUserPreferences } from "#/lib/user-preferences";

export type BoatStatus = FunctionReturnType<typeof api.boatAccounts.status>;
export type SandboxKeyStatus = FunctionReturnType<typeof api.sandboxKeys.status>;

export function settingsErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (data && typeof data === "object" && "message" in data && typeof data.message === "string") return data.message;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

const PROVIDERS: Record<SandboxBackendName, { features: readonly string[]; keyUrl?: string; keyHint?: string; note: string }> = {
  boat: {
    features: ["Desktop", "Browser", "Terminal", "Previews", "Forks", "Snapshots"],
    note: "Connect with your Boat account. Boat bills you directly.",
  },
  sail: {
    features: ["Desktop", "Terminal", "Forks", "Snapshots"],
    keyUrl: "https://app.sailresearch.com/",
    keyHint: "In Sail, open API Keys.",
    note: "A Sail key can manage everything on your Sail account. Sail bills you directly.",
  },
  boxcompute: {
    features: ["Persistent disk", "Stops when idle"],
    keyUrl: "https://app.boxcompute.ai/api-keys",
    keyHint: "Give it sandbox read, create, execute and delete access.",
    note: "Machines live in a BoxCompute workspace named Multibox. A command runs for at most 15 minutes. BoxCompute bills you directly.",
  },
  bruny: {
    features: ["Pauses when idle"],
    keyUrl: "https://app.bruny.dev/api-keys",
    keyHint: "Bruny needs a payment card on your account to start machines.",
    note: "Multibox pauses idle Bruny machines so Bruny keeps them. Bruny bills you directly.",
  },
};

const actionClass =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-border/80 px-3 text-xs font-medium text-foreground/85 outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60";

const MENU_ITEM = "gap-2.5 rounded-md px-2 py-1.5 text-[13px]";
const MENU_ICON = "size-3.5 text-muted-foreground";

function ProviderMenu({
  backend,
  busy,
  disabled,
  canMakeDefault,
  onMakeDefault,
  onReplaceKey,
  removeLabel,
  onRemove,
}: {
  backend: SandboxBackendName;
  busy: boolean;
  disabled: boolean;
  canMakeDefault: boolean;
  onMakeDefault: () => void;
  onReplaceKey?: () => void;
  removeLabel: string;
  onRemove: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={<button type="button" aria-label={`${SANDBOX_BACKEND_LABELS[backend]} options`} className={cn(actionClass, "w-8 justify-center px-0")} />}
      >
        {busy ? <Loader className="size-3.5 animate-spin" aria-hidden="true" /> : <MoreHorizontal className="size-4" aria-hidden="true" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-48 rounded-[var(--radius-xl)] p-1 shadow-lg">
        {canMakeDefault ? (
          <DropdownMenuItem className={MENU_ITEM} onClick={onMakeDefault}>
            <Star className={MENU_ICON} />
            Use for new threads
          </DropdownMenuItem>
        ) : null}
        {onReplaceKey ? (
          <DropdownMenuItem className={MENU_ITEM} onClick={onReplaceKey}>
            <Key className={MENU_ICON} />
            Replace key
          </DropdownMenuItem>
        ) : null}
        {canMakeDefault || onReplaceKey ? <DropdownMenuSeparator className="mx-0 my-1" /> : null}
        <DropdownMenuItem className={MENU_ITEM} variant="destructive" onClick={onRemove}>
          {onReplaceKey ? <Trash className="size-3.5" /> : <LogOut className="size-3.5" />}
          {removeLabel}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function boatStatusLine(status: BoatStatus) {
  if (status.connected) return status.email ?? status.login ?? "Connected";
  return status.revoked ? "Boat disconnected Multibox. Connect it again to keep using it." : "Not connected";
}

function keyStatusLine(status: SandboxKeyStatus[ApiKeyBackend]) {
  if (!status.connected) return "Not connected";
  return [status.account, `Key ending in ${status.keyHint}`].filter(Boolean).join(" · ");
}

function DefaultBadge() {
  return (
    <span className="rounded-full bg-foreground/[0.07] px-1.5 py-px text-[10.5px] font-medium tracking-wide text-foreground/70 uppercase">
      Default
    </span>
  );
}

function FeatureList({ features }: { features: readonly string[] }) {
  return (
    <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Works in Multibox">
      {features.map((feature) => (
        <li key={feature} className="rounded-[5px] border border-border/70 px-1.5 py-px text-[10.5px] leading-4 text-muted-foreground">
          {feature}
        </li>
      ))}
    </ul>
  );
}

function ProviderRow({
  backend,
  isDefault,
  status,
  actions,
  error,
  children,
}: {
  backend: SandboxBackendName;
  isDefault: boolean;
  status: ReactNode;
  actions: ReactNode;
  error?: string;
  children?: ReactNode;
}) {
  return (
    <div className="px-4 py-3.5">
      <div className="flex items-start gap-3.5">
        <SandboxProviderTile backend={backend} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="text-[13px] font-medium text-foreground">{SANDBOX_BACKEND_LABELS[backend]}</p>
            {isDefault ? <DefaultBadge /> : null}
          </div>
          <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground">{status}</p>
          <FeatureList features={PROVIDERS[backend].features} />
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>
      </div>
      {children}
      {error ? <p role="alert" className="mt-2.5 pl-[50px] text-xs leading-5 text-destructive">{error}</p> : null}
    </div>
  );
}

function ApiKeyForm({
  backend,
  replacing,
  busy,
  onSave,
  onCancel,
}: {
  backend: ApiKeyBackend;
  replacing: boolean;
  busy: boolean;
  onSave: (apiKey: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const label = SANDBOX_BACKEND_LABELS[backend];
  const { keyUrl, keyHint, note } = PROVIDERS[backend];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const apiKey = value.trim();
    if (apiKey) onSave(apiKey);
  };
  return (
    <form onSubmit={submit} className="mt-3 flex flex-col gap-2.5 pl-[50px]">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          aria-label={`${label} API key`}
          placeholder={replacing ? `Paste a new ${label} key` : `Paste your ${label} API key`}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          disabled={busy}
          className="h-8 min-w-40 flex-1 text-sm"
        />
        <Button type="submit" size="sm" disabled={busy || !value.trim()}>
          {busy ? <Loader className="size-3.5 animate-spin" aria-hidden="true" /> : null}
          {replacing ? "Replace" : "Save"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        {keyHint}{" "}
        {keyUrl ? (
          <a className="inline-flex items-center gap-0.5 text-foreground/80 underline-offset-4 hover:underline" href={keyUrl} target="_blank" rel="noreferrer">
            Get a key <ArrowUpRight className="size-3" aria-hidden />
          </a>
        ) : null}
        <br />
        {note} Multibox stores the key encrypted and uses it only for your sandboxes.
      </p>
    </form>
  );
}

export function SandboxProviderSettings({
  boat,
  keys,
  onDisconnectBoat,
  onSaveKey,
  onRemoveKey,
}: {
  boat: BoatStatus | undefined;
  keys: SandboxKeyStatus | undefined;
  onDisconnectBoat: () => Promise<unknown>;
  onSaveKey: (backend: ApiKeyBackend, apiKey: string) => Promise<unknown>;
  onRemoveKey: (backend: ApiKeyBackend) => Promise<unknown>;
}) {
  const { preferences, loaded, update } = useUserPreferences();
  const [editing, setEditing] = useState<ApiKeyBackend>();
  const [busy, setBusy] = useState<SandboxBackendName>();
  const [errors, setErrors] = useState<Partial<Record<SandboxBackendName, string>>>({});

  const connected = (backend: SandboxBackendName) =>
    isApiKeyBackend(backend) ? keys?.[backend].connected === true : true;
  const defaultBackend = connected(preferences.sandboxBackend) ? preferences.sandboxBackend : DEFAULT_SANDBOX_BACKEND;

  const run = async (backend: SandboxBackendName, change: () => Promise<unknown>, failure: string) => {
    setBusy(backend);
    setErrors((current) => ({ ...current, [backend]: undefined }));
    try {
      await change();
      return true;
    } catch (cause) {
      setErrors((current) => ({ ...current, [backend]: settingsErrorMessage(cause, failure) }));
      return false;
    } finally {
      setBusy(undefined);
    }
  };

  const makeDefault = (backend: SandboxBackendName) =>
    void run(backend, () => update({ sandboxBackend: backend }), "Could not change the default. Try again.");


  return (
    <SettingsSection
      title="Providers"
      description="Each thread runs on its own machine on one of your accounts. New threads use the default; pick another when you start a thread."
    >
      {SANDBOX_BACKENDS.map((backend) => {
        const isBusy = busy === backend;
        if (!isApiKeyBackend(backend)) {
          return (
            <ProviderRow
              key={backend}
              backend={backend}
              isDefault={backend === defaultBackend}
              status={boat ? boatStatusLine(boat) : "Checking…"}
              error={errors[backend]}
              actions={boat === undefined ? null : boat.connected ? (
                <ProviderMenu
                  backend={backend}
                  busy={isBusy}
                  disabled={busy !== undefined}
                  canMakeDefault={loaded && backend !== defaultBackend}
                  onMakeDefault={() => makeDefault(backend)}
                  removeLabel="Disconnect Boat"
                  onRemove={() => void run(backend, onDisconnectBoat, "Could not disconnect Boat.")}
                />
              ) : (
                <a href="/api/boat/connect" className={actionClass}>{boat.revoked ? "Connect again" : "Connect"}</a>
              )}
            />
          );
        }
        const status = keys?.[backend];
        const hasKey = status?.connected === true;
        return (
          <ProviderRow
            key={backend}
            backend={backend}
            isDefault={backend === defaultBackend}
            status={status ? keyStatusLine(status) : "Checking…"}
            error={errors[backend]}
            actions={status === undefined || editing === backend ? null : hasKey ? (
              <ProviderMenu
                backend={backend}
                busy={isBusy}
                disabled={busy !== undefined}
                canMakeDefault={loaded && backend !== defaultBackend}
                onMakeDefault={() => makeDefault(backend)}
                onReplaceKey={() => setEditing(backend)}
                removeLabel="Remove key"
                onRemove={() => void run(backend, () => onRemoveKey(backend), `Could not remove the ${SANDBOX_BACKEND_LABELS[backend]} key.`)}
              />
            ) : (
              <button type="button" className={actionClass} onClick={() => setEditing(backend)}>
                <Key className="size-3.5" aria-hidden="true" />
                Add key
              </button>
            )}
          >
            {editing === backend ? (
              <ApiKeyForm
                backend={backend}
                replacing={hasKey}
                busy={isBusy}
                onCancel={() => setEditing(undefined)}
                onSave={(apiKey) => void run(backend, () => onSaveKey(backend, apiKey), `Could not save the ${SANDBOX_BACKEND_LABELS[backend]} key.`)
                  .then((saved) => saved && setEditing(undefined))}
              />
            ) : null}
          </ProviderRow>
        );
      })}
    </SettingsSection>
  );
}

const RETENTION_OPTIONS = [
  { value: 7, label: "7 days" },
  { value: 14, label: "14 days" },
  { value: 30, label: "30 days" },
] as const satisfies readonly { value: SandboxRetentionDays; label: string }[];

export function SandboxCleanupSettings() {
  const { preferences, loaded, update } = useUserPreferences();
  const [error, setError] = useState<string>();
  const save = (sandboxRetentionDays: SandboxRetentionDays) => {
    setError(undefined);
    update({ sandboxRetentionDays }).catch(() => setError("Could not save that setting. Try again."));
  };

  return (
    <div className="flex flex-col gap-3">
      <SettingsSection title="Cleanup">
        <SettingsRow
          label="Delete unused sandboxes after"
          description="Work that was never pushed is deleted with the sandbox. The thread stays."
        >
          <SettingsSelect
            label="Delete unused sandboxes after"
            value={preferences.sandboxRetentionDays}
            options={RETENTION_OPTIONS}
            disabled={!loaded}
            onChange={save}
          />
        </SettingsRow>
      </SettingsSection>
      <p className="px-1 text-xs leading-5 text-muted-foreground">
        When a pull request merges, its sandbox is deleted right away unless it still has unpushed work. Your next message in the thread starts a new one.
      </p>
      {error ? <p role="alert" className="px-1 text-xs leading-5 text-destructive">{error}</p> : null}
    </div>
  );
}
