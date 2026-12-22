import { api } from "@kael/backend/convex/_generated/api";
import { Button } from "@kael/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@kael/ui/components/dropdown-menu";
import { Folder, Key, MoreHorizontal, Plus, Refresh, Trash, Wrench } from "@kael/ui/components/icons";
import { Input } from "@kael/ui/components/input";
import { Switch } from "@kael/ui/components/switch";
import { cn } from "@kael/ui/lib/utils";
import { useMutation, useQuery as useServerQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { KaelLoader } from "#/components/kael-loader";
import { SettingsSection } from "#/components/settings/settings-section";
import { SettingsSelect } from "#/components/settings/settings-select";
import { fetchJson } from "#/lib/fetch-json";
import {
  isMcpSignInOutcome,
  MAX_MCP_SERVERS,
  MCP_API,
  MCP_SIGN_IN_OUTCOMES,
  type McpAuthKind,
  type McpServersResponse,
  type McpServerView,
  type McpTestResponse,
} from "#/lib/mcp-servers";

type McpAuthInput =
  | { kind: "none" | "oauth" }
  | { kind: "token"; token: string }
  | { kind: "header"; name: string; value: string };

type McpChange =
  | { method: "POST"; body: { name: string; url: string; auth: McpAuthInput } }
  | { method: "PATCH"; body: { id: string; enabled?: boolean; projectIds?: string[] | null; auth?: McpAuthInput } }
  | { method: "DELETE"; body: { id: string } };

export interface McpProject {
  readonly projectId: string;
  readonly repoFullName: string;
}

const actionClass =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-border/80 px-3 text-xs font-medium text-foreground/85 outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60";
const MENU_ITEM = "gap-2.5 rounded-md px-2 py-1.5 text-[13px]";
const MENU_ICON = "size-3.5 text-muted-foreground";

const AUTH_OPTIONS = [
  { value: "oauth", label: "Sign in" },
  { value: "token", label: "Access token" },
  { value: "header", label: "Custom header" },
  { value: "none", label: "None" },
] as const satisfies readonly { value: McpAuthKind; label: string }[];

const send = <T,>(path: string, method: string, body: unknown, errorMessage: string) => fetchJson<T>(`${MCP_API}/${path}`, {
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  errorMessage,
});

function accessLine(server: McpServerView) {
  if (server.auth === "oauth") return server.signedIn ? "Signed in" : "Not signed in";
  if (server.auth === "token") return "Access token";
  return server.auth === "header" ? `${server.headerName ?? "Custom"} header` : "No sign-in";
}

function projectsLine({ projectIds }: McpServerView) {
  if (!projectIds) return "Every project";
  return projectIds.length === 1 ? "1 project" : `${projectIds.length} projects`;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs text-muted-foreground">
      {label}
      {children}
    </label>
  );
}

function useAuthFields(kind: McpAuthKind) {
  const [headerName, setHeaderName] = useState("");
  const [secret, setSecret] = useState("");
  const input: McpAuthInput | undefined = kind === "none" || kind === "oauth"
    ? { kind }
    : !secret.trim() ? undefined
      : kind === "token" ? { kind, token: secret.trim() }
        : headerName.trim() ? { kind, name: headerName.trim(), value: secret.trim() } : undefined;
  const fields = kind === "none" || kind === "oauth" ? null : (
    <div className="flex flex-col gap-3 sm:flex-row">
      {kind === "header" ? (
        <Field label="Header name">
          <Input value={headerName} onChange={(event) => setHeaderName(event.target.value)} placeholder="X-Api-Key" autoComplete="off" spellCheck={false} />
        </Field>
      ) : null}
      <Field label={kind === "token" ? "Access token" : "Header value"}>
        <Input type="password" value={secret} onChange={(event) => setSecret(event.target.value)} autoComplete="off" spellCheck={false} />
      </Field>
    </div>
  );
  return { input, fields };
}

function AddServerForm({ busy, onAdd, onCancel }: {
  busy: boolean;
  onAdd: (server: { name: string; url: string; auth: McpAuthInput }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<McpAuthKind>("oauth");
  const auth = useAuthFields(kind);
  const ready = Boolean(name.trim() && url.trim() && auth.input);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && auth.input) onAdd({ name: name.trim(), url: url.trim(), auth: auth.input });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <Field label="Name">
          <Input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Linear" maxLength={60} autoComplete="off" />
        </Field>
        <Field label="Address">
          <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://mcp.example.com/mcp" inputMode="url" autoComplete="off" spellCheck={false} />
        </Field>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">Access</span>
        <SettingsSelect label="Access" value={kind} options={AUTH_OPTIONS} onChange={setKind} className="w-40" />
      </div>
      {auth.fields}
      <p className="text-xs leading-5 text-muted-foreground">
        Kael can use every tool a server offers, including ones that change things, and does so without asking first. Add only servers you trust, with the least access that works.
      </p>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || !ready}>
          {busy ? <KaelLoader /> : null}
          Add server
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function ReplaceSecretForm({ kind, busy, onSave, onCancel }: {
  kind: McpAuthKind;
  busy: boolean;
  onSave: (auth: McpAuthInput) => void;
  onCancel: () => void;
}) {
  const auth = useAuthFields(kind);
  return (
    <form
      className="mt-3 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (auth.input) onSave(auth.input);
      }}
    >
      {auth.fields}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || !auth.input}>Replace</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function ProjectMenu({ server, projects, disabled, onChange }: {
  server: McpServerView;
  projects: readonly McpProject[];
  disabled: boolean;
  onChange: (projectIds: string[] | null) => void;
}) {
  const chosen = server.projectIds;
  const known = projects.map(({ projectId }) => projectId);
  const toggle = (projectId: string, checked: boolean) =>
    onChange(known.filter((id) => id === projectId ? checked : chosen?.includes(id)));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={<button type="button" aria-label={`Projects that use ${server.name}`} className={cn(actionClass, "px-2.5")} />}
      >
        <Folder className="size-3.5" aria-hidden="true" />
        {projectsLine(server)}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="max-h-80 w-64 overflow-y-auto">
        <DropdownMenuCheckboxItem className="text-[13px]" checked={!chosen} onCheckedChange={(checked) => onChange(checked ? null : [])}>
          Every project
        </DropdownMenuCheckboxItem>
        {projects.length > 0 ? <DropdownMenuSeparator className="mx-0 my-1" /> : null}
        {projects.map(({ projectId, repoFullName }) => (
          <DropdownMenuCheckboxItem
            key={projectId}
            className="text-[13px]"
            closeOnClick={false}
            checked={chosen?.includes(projectId) ?? false}
            onCheckedChange={(checked) => toggle(projectId, checked)}
          >
            <span className="truncate">{repoFullName}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ToolList({ tools }: { tools: McpTestResponse["tools"] }) {
  return (
    <div className="mt-3 rounded-md border border-border/60 px-3 py-2">
      <p role="status" className="text-xs text-foreground/80">Connected. {tools.length === 1 ? "1 tool" : `${tools.length} tools`}.</p>
      {tools.length > 0 ? (
        <ul className="minimal-scrollbar mt-1.5 flex max-h-56 flex-col gap-1.5 overflow-y-auto text-xs leading-5">
          {tools.map(({ name, description }) => (
            <li key={name} className="min-w-0">
              <code className="text-foreground/85">{name}</code>
              {description ? <span className="line-clamp-2 text-muted-foreground">{description}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ServerRow({ server, projects, busy, onChange, onTest }: {
  server: McpServerView;
  projects: readonly McpProject[];
  busy: boolean;
  onChange: (change: McpChange) => Promise<unknown>;
  onTest: (id: string) => Promise<McpTestResponse>;
}) {
  const [replacing, setReplacing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [tools, setTools] = useState<McpTestResponse["tools"]>();
  const [error, setError] = useState<string>();
  const signIn = useRef<HTMLFormElement>(null);
  const { id } = server;
  const needsSignIn = server.auth === "oauth" && !server.signedIn;
  const hasSecret = server.auth === "token" || server.auth === "header";

  const attempt = async (action: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await action();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change the server.");
      return false;
    }
  };
  const change = (body: Omit<Extract<McpChange, { method: "PATCH" }>["body"], "id">) =>
    attempt(() => onChange({ method: "PATCH", body: { id, ...body } }));
  const test = async () => {
    setTesting(true);
    setTools(undefined);
    await attempt(async () => setTools((await onTest(id)).tools));
    setTesting(false);
  };

  return (
    <div className="px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <p className="truncate text-[13px] font-medium text-foreground">{server.name}</p>
          <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground">{accessLine(server)} · {URL.canParse(server.url) ? new URL(server.url).host : server.url}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {server.auth === "oauth" ? (
            <form ref={signIn} className={needsSignIn ? undefined : "hidden"} method="post" action={`${MCP_API}/connect?server=${encodeURIComponent(id)}`}>
              {needsSignIn ? <button type="submit" className={actionClass}>Sign in</button> : null}
            </form>
          ) : null}
          {needsSignIn ? null : (
            <button type="button" className={actionClass} disabled={busy || testing} onClick={() => void test()}>
              {testing ? <KaelLoader /> : <Wrench className="size-3.5" aria-hidden="true" />}
              Test
            </button>
          )}
          <ProjectMenu server={server} projects={projects} disabled={busy} onChange={(projectIds) => void change({ projectIds })} />
          <Switch aria-label={`Use ${server.name}`} checked={server.enabled} disabled={busy} onCheckedChange={(enabled) => void change({ enabled })} />
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={busy}
              render={<button type="button" aria-label={`${server.name} options`} className={cn(actionClass, "w-8 justify-center px-0")} />}
            >
              {busy ? <KaelLoader /> : <MoreHorizontal className="size-4" aria-hidden="true" />}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="w-48 rounded-[var(--radius-xl)] p-1 shadow-lg">
              {server.auth === "oauth" ? (
                <DropdownMenuItem className={MENU_ITEM} onClick={() => signIn.current?.requestSubmit()}>
                  <Refresh className={MENU_ICON} />
                  Sign in again
                </DropdownMenuItem>
              ) : null}
              {hasSecret ? (
                <DropdownMenuItem className={MENU_ITEM} onClick={() => setReplacing(true)}>
                  <Key className={MENU_ICON} />
                  {server.auth === "token" ? "Replace token" : "Replace header"}
                </DropdownMenuItem>
              ) : null}
              {server.auth === "none" ? null : <DropdownMenuSeparator className="mx-0 my-1" />}
              <DropdownMenuItem className={MENU_ITEM} variant="destructive" onClick={() => void attempt(() => onChange({ method: "DELETE", body: { id } }))}>
                <Trash className="size-3.5" />
                Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {replacing ? (
        <ReplaceSecretForm
          kind={server.auth}
          busy={busy}
          onCancel={() => setReplacing(false)}
          onSave={(auth) => void change({ auth }).then((saved) => saved && setReplacing(false))}
        />
      ) : null}
      {tools ? <ToolList tools={tools} /> : null}
      {error ? <p role="alert" className="mt-2.5 text-xs leading-5 text-destructive">{error}</p> : null}
    </div>
  );
}

export function McpServerSettings({ servers, projects, busy, onChange, onTest }: {
  servers: readonly McpServerView[] | undefined;
  projects: readonly McpProject[];
  busy: boolean;
  onChange: (change: McpChange) => Promise<unknown>;
  onTest: (id: string) => Promise<McpTestResponse>;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string>();
  const add = async (body: Extract<McpChange, { method: "POST" }>["body"]) => {
    setError(undefined);
    try {
      await onChange({ method: "POST", body });
      setAdding(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add the server.");
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <SettingsSection
        title="Servers"
        description="Remote servers over Streamable HTTP. Their tools join your threads from the next message."
        action={adding || !servers ? null : (
          <button type="button" className={actionClass} disabled={servers.length >= MAX_MCP_SERVERS} onClick={() => setAdding(true)}>
            <Plus className="size-3.5" aria-hidden="true" />
            Add server
          </button>
        )}
      >
        {adding ? <AddServerForm busy={busy} onAdd={(server) => void add(server)} onCancel={() => setAdding(false)} /> : null}
        {servers?.map((server) => (
          <ServerRow key={server.id} server={server} projects={projects} busy={busy} onChange={onChange} onTest={onTest} />
        ))}
        {servers?.length === 0 && !adding ? <p className="px-4 py-6 text-center text-xs text-muted-foreground">No servers yet.</p> : null}
        {servers ? null : <p className="px-4 py-6 text-center text-xs text-muted-foreground">Loading servers…</p>}
      </SettingsSection>
      {error ? <p role="alert" className="px-1 text-xs leading-5 text-destructive">{error}</p> : null}
      <p className="px-1 text-xs leading-5 text-muted-foreground">
        Only Kael’s own agent uses these tools. Claude Code, Codex, OpenCode, Grok Build and Amp do not: they run inside the sandbox, and Kael keeps your credentials out of it. Subagents that only read on a shared sandbox do not get them either.
      </p>
    </div>
  );
}

const QUERY_KEY = ["mcp", "servers"] as const;

export function SettingsMcp() {
  const outcome = useRouterState({ select: (router) => new URLSearchParams(router.location.searchStr).get("mcp") });
  const projects = useQuery(api.projects.list, {});
  const { data, error, refetch } = useServerQuery({
    queryKey: QUERY_KEY,
    retry: false,
    queryFn: () => fetchJson<McpServersResponse>(`${MCP_API}/servers`, { errorMessage: "Could not load your MCP servers." }),
  });
  const { mutateAsync, isPending } = useMutation({
    mutationFn: ({ method, body }: McpChange) => send<McpServersResponse>("servers", method, body, "Could not change your MCP servers."),
    onSettled: () => refetch(),
  });
  return (
    <div className="flex flex-col gap-4">
      {isMcpSignInOutcome(outcome) ? (
        <p role={outcome === "connected" ? "status" : "alert"} className={cn("text-xs leading-5", outcome === "connected" ? "text-foreground/80" : "text-destructive")}>
          {MCP_SIGN_IN_OUTCOMES[outcome]}
        </p>
      ) : null}
      {error ? <p role="alert" className="text-xs leading-5 text-destructive">{error.message}</p> : (
        <McpServerSettings
          servers={data?.servers}
          projects={projects ?? []}
          busy={isPending}
          onChange={mutateAsync}
          onTest={(id) => send<McpTestResponse>("tools", "POST", { id }, "Could not test the server.")}
        />
      )}
    </div>
  );
}
