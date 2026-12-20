import type { api } from "@multibox/backend/convex/_generated/api";
import type { SandboxRetentionDays } from "@multibox/backend/convex/lib/userPreferences";
import {
  API_KEY_BACKENDS,
  type ApiKeyBackend,
  DEFAULT_SANDBOX_BACKEND,
  SANDBOX_BACKEND_LABELS,
  type SandboxBackendName,
} from "@multibox/shared/sandbox-backends";
import type { FunctionReturnType } from "convex/server";
import { Button } from "@multibox/ui/components/button";
import { ArrowUpRight, Loader } from "@multibox/ui/components/icons";
import { Input } from "@multibox/ui/components/input";
import { ConvexError } from "convex/values";
import { useState, type FormEvent } from "react";

import { BoatLogo } from "#/components/icons/boat-logo";
import { SettingsRow, SettingsSection } from "#/components/settings/settings-section";
import { SettingsSelect } from "#/components/settings/settings-select";
import { useUserPreferences } from "#/lib/user-preferences";

export type BoatStatus = FunctionReturnType<typeof api.boatAccounts.status>;
export type SandboxKeyStatus = FunctionReturnType<typeof api.sandboxKeys.status>;
type ApiKeyStatus = SandboxKeyStatus[ApiKeyBackend];

const buttonClass =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-border/80 px-3 text-xs font-medium text-foreground/85 outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60";

function accountDescription(status: BoatStatus) {
  if (status.connected) {
    const identity = status.email ?? status.login;
    return identity ? `${identity}. Boat bills you directly for these sandboxes.` : "Boat bills you directly for these sandboxes.";
  }
  if (status.revoked) return "Boat disconnected Multibox from your account. Connect it again to keep using sandboxes.";
  return "Threads run in sandboxes on your own Boat account. Connect it to start a thread.";
}

export function SandboxAccountSettings({
  status,
  busy,
  error,
  onDisconnect,
}: {
  status: BoatStatus | undefined;
  busy: boolean;
  error?: string;
  onDisconnect: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <SettingsSection title="Boat account">
        <SettingsRow
          label="Your Boat account"
          description={status ? accountDescription(status) : undefined}
          icon={(
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#263FA9] text-white">
              <BoatLogo className="size-[18px]" />
            </span>
          )}
        >
          {status === undefined ? null : status.connected ? (
            <button type="button" className={buttonClass} disabled={busy} onClick={onDisconnect}>
              {busy ? <Loader className="size-3.5 animate-spin" aria-hidden="true" /> : null}
              Disconnect
            </button>
          ) : (
            <a href="/api/boat/connect" className={buttonClass}>
              {status.revoked ? "Connect again" : "Connect"}
            </a>
          )}
        </SettingsRow>
      </SettingsSection>
      {status?.connected ? (
        <p className="px-1 text-xs leading-5 text-muted-foreground">
          Disconnecting stops Multibox from reaching the sandboxes on your Boat account.
        </p>
      ) : null}
      {error ? <p role="alert" className="px-1 text-xs leading-5 text-destructive">{error}</p> : null}
    </div>
  );
}

export function settingsErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (data && typeof data === "object" && "message" in data && typeof data.message === "string") return data.message;
  }
  return fallback;
}

const API_KEY_COPY: Record<ApiKeyBackend, { title: string; url: string; linkText: string; connected: string; disconnected: string; note: string }> = {
  sail: {
    title: "Sail Research account",
    url: "https://app.sailresearch.com/",
    linkText: "Open Sail, then API Keys",
    connected: "Sail bills you directly for these sandboxes.",
    disconnected: "Add a key to run threads in Sailboxes on your own Sail account.",
    note: "A Sail key can manage everything on your Sail account. Multibox stores it encrypted and uses it only for your sandboxes. Sail machines don’t have a live desktop, browser, terminal or port previews in Multibox yet.",
  },
  boxcompute: {
    title: "BoxCompute account",
    url: "https://app.boxcompute.ai/api-keys",
    linkText: "Open BoxCompute API keys",
    connected: "BoxCompute bills you directly for these sandboxes.",
    disconnected: "Add a key with sandbox read, create, execute and delete access to run threads on your own BoxCompute account.",
    note: "Multibox stores the key encrypted and uses it only for your sandboxes, in a BoxCompute workspace named Multibox. BoxCompute machines stop when idle and keep their files. They can’t be forked or snapshotted, have no desktop, terminal or port previews in Multibox, and a single command runs for at most 15 minutes.",
  },
  bruny: {
    title: "Bruny account",
    url: "https://app.bruny.dev/api-keys",
    linkText: "Open Bruny API keys",
    connected: "Bruny bills you directly for these sandboxes.",
    disconnected: "Add a key to run threads on your own Bruny account.",
    note: "Multibox stores the key encrypted and uses it only for your sandboxes. It pauses idle Bruny machines so Bruny keeps them instead of deleting them. Bruny machines can’t be forked or snapshotted and have no desktop, terminal or port previews in Multibox.",
  },
};

export function ApiKeyAccountSettings({
  backend,
  status,
  onSave,
  onRemove,
}: {
  backend: ApiKeyBackend;
  status: ApiKeyStatus | undefined;
  onSave: (apiKey: string) => Promise<unknown>;
  onRemove: () => Promise<unknown>;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const label = SANDBOX_BACKEND_LABELS[backend];
  const copy = API_KEY_COPY[backend];

  const run = async (change: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await change();
      setValue("");
    } catch (cause) {
      setError(settingsErrorMessage(cause, failure));
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    const apiKey = value.trim();
    if (apiKey) void run(() => onSave(apiKey), `Could not save the ${label} API key.`);
  };

  const connected = status?.connected === true;
  const account = status?.connected && status.account ? `${status.account}. ` : "";
  return (
    <div className="flex flex-col gap-3">
      <SettingsSection title={copy.title}>
        <form onSubmit={save} className="flex flex-col gap-3 px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">Your {label} API key</p>
              <p className="text-xs leading-5 text-muted-foreground">
                {status === undefined ? "Checking for a saved key…" : status.connected
                  ? `${account}Key ending in ${status.keyHint}. ${copy.connected}`
                  : copy.disconnected}
              </p>
            </div>
            {connected ? null : (
              <a className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:underline" href={copy.url} target="_blank" rel="noreferrer">
                {copy.linkText} <ArrowUpRight className="size-3.5" aria-hidden />
              </a>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label={`${label} API key`}
              placeholder={connected ? "Paste a new key to replace it" : `Paste your ${label} API key`}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              disabled={busy}
              className="min-w-40 flex-1 text-sm"
            />
            <div className="flex gap-2">
              <Button type="submit" className="h-9 px-4" disabled={busy || !value.trim()}>
                {busy ? <Loader className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                {connected ? "Replace" : "Save"}
              </Button>
              {connected ? (
                <Button type="button" variant="outline" className="h-9 px-4" disabled={busy} onClick={() => void run(onRemove, `Could not remove the ${label} API key.`)}>
                  Remove
                </Button>
              ) : null}
            </div>
          </div>
        </form>
      </SettingsSection>
      <p className="px-1 text-xs leading-5 text-muted-foreground">{copy.note}</p>
      {error ? <p role="alert" className="px-1 text-xs leading-5 text-destructive">{error}</p> : null}
    </div>
  );
}

export function DefaultSandboxSettings({ keys }: { keys: SandboxKeyStatus | undefined }) {
  const { preferences, loaded, update } = useUserPreferences();
  const [error, setError] = useState<string>();
  const options = [DEFAULT_SANDBOX_BACKEND, ...API_KEY_BACKENDS.filter((backend) => keys?.[backend].connected)]
    .map((backend) => ({ value: backend, label: SANDBOX_BACKEND_LABELS[backend] }));
  const value = options.some((option) => option.value === preferences.sandboxBackend) ? preferences.sandboxBackend : DEFAULT_SANDBOX_BACKEND;
  const save = (sandboxBackend: SandboxBackendName) => {
    setError(undefined);
    update({ sandboxBackend }).catch(() => setError("Could not save that setting. Try again."));
  };

  return (
    <div className="flex flex-col gap-3">
      <SettingsSection title="New threads">
        <SettingsRow
          label="Run new threads on"
          description="You can pick another provider for a single thread when you start it. A thread keeps its machine’s provider."
        >
          <SettingsSelect label="Run new threads on" value={value} options={options} disabled={!loaded || keys === undefined} onChange={save} />
        </SettingsRow>
      </SettingsSection>
      {error ? <p role="alert" className="px-1 text-xs leading-5 text-destructive">{error}</p> : null}
    </div>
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
