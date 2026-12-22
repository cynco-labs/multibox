import { api } from "@kael/backend/convex/_generated/api";
import {
  hashWebhookSecret,
  MAX_AUTOMATION_NAME_LENGTH,
  MAX_AUTOMATION_PROMPT_LENGTH,
  MAX_AUTOMATIONS,
  type AutomationRunStatus,
  type AutomationTarget,
} from "@kael/shared/automation";
import { formatRelativeTime } from "@kael/shared/relative-time";
import { waitTimeLabel } from "@kael/shared/thread-wait";
import { Button } from "@kael/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@kael/ui/components/dropdown-menu";
import { Check, Copy, History, Key, MoreHorizontal, Pencil, Play, Plus, Trash } from "@kael/ui/components/icons";
import { Input } from "@kael/ui/components/input";
import { Switch } from "@kael/ui/components/switch";
import { Textarea } from "@kael/ui/components/textarea";
import { cn } from "@kael/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type FormEvent, type ReactNode } from "react";

import { KaelLoader } from "#/components/kael-loader";
import { settingsErrorMessage } from "#/components/settings/settings-sandboxes";
import { SettingsSection } from "#/components/settings/settings-section";
import { SettingsSelect } from "#/components/settings/settings-select";
import {
  type AutomationForm,
  type AutomationKind,
  emptyForm,
  formOf,
  formReady,
  nextRunOf,
  type Repeat,
  triggerLine,
  triggerOf,
  WEEKDAYS,
  webhookSecret,
} from "#/lib/automation-form";
import { fetchJson } from "#/lib/fetch-json";

type Automation = FunctionReturnType<typeof api.automations.list>[number];
type AutomationRun = FunctionReturnType<typeof api.automations.runs>[number];

interface AutomationProject {
  readonly projectId: string;
  readonly repoFullName: string;
  readonly defaultBranch?: string | undefined;
}

const actionClass =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-border/80 px-3 text-xs font-medium text-foreground/85 outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";
const MENU_ITEM = "gap-2.5 rounded-md px-2 py-1.5 text-[13px]";
const MENU_ICON = "size-3.5 text-muted-foreground";

const KIND_OPTIONS = [
  { value: "schedule", label: "On a schedule" },
  { value: "pull_request_opened", label: "When a pull request opens" },
  { value: "push", label: "When a branch is pushed" },
  { value: "webhook", label: "When a webhook is called" },
] as const satisfies readonly { value: AutomationKind; label: string }[];

const REPEAT_OPTIONS = [
  { value: "hourly", label: "Every hour" },
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Every week" },
  { value: "custom", label: "Custom (cron)" },
] as const satisfies readonly { value: Repeat; label: string }[];

const WEEKDAY_OPTIONS = WEEKDAYS.map((label, index) => ({ value: String(index), label }));

const TARGET_OPTIONS = [
  { value: "new_thread", label: "A new thread each time" },
  { value: "one_thread", label: "The same thread" },
] as const satisfies readonly { value: AutomationTarget; label: string }[];

const DAILY_LIMITS = [1, 3, 5, 10, 25, 50];

const KIND_NOTES: Record<AutomationKind, string | undefined> = {
  schedule: undefined,
  pull_request_opened: "Runs only when someone with write access to the repository opens the pull request.",
  push: "Runs only when someone with write access to the repository pushes.",
  webhook: "You get a URL and a secret after you save. Whatever the caller sends is added to the prompt as data.",
};

const STATUS_LABELS: Record<AutomationRunStatus, string> = {
  pending: "Waiting",
  started: "Started",
  failed: "Failed",
  skipped: "Skipped",
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Choice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
    </div>
  );
}

function ScheduleFields({ form, now, change }: { form: AutomationForm; now: number; change: (patch: Partial<AutomationForm>) => void }) {
  const next = nextRunOf(form, now);
  const timed = form.repeat === "daily" || form.repeat === "weekdays" || form.repeat === "weekly";
  return (
    <>
      <Choice label="Repeats">
        <SettingsSelect label="Repeats" value={form.repeat} options={REPEAT_OPTIONS} onChange={(repeat) => change({ repeat })} className="w-36" />
        {form.repeat === "weekly" ? (
          <SettingsSelect label="Day" value={form.weekday} options={WEEKDAY_OPTIONS} onChange={(weekday) => change({ weekday })} />
        ) : null}
        {timed ? (
          <Input type="time" required aria-label="Time" value={form.time} onChange={(event) => event.target.value && change({ time: event.target.value })} className="h-8 w-32 text-[13px] md:text-[13px]" />
        ) : null}
      </Choice>
      <div className="flex flex-col gap-3 sm:flex-row">
        {form.repeat === "custom" ? (
          <Field label="Cron">
            <Input value={form.cron} onChange={(event) => change({ cron: event.target.value })} placeholder="0 9 * * 1-5" autoComplete="off" spellCheck={false} className="font-mono" />
          </Field>
        ) : null}
        <Field label="Time zone">
          <Input value={form.timeZone} onChange={(event) => change({ timeZone: event.target.value })} list="automation-time-zones" autoComplete="off" spellCheck={false} />
        </Field>
        <datalist id="automation-time-zones">
          {Intl.supportedValuesOf("timeZone").map((zone) => <option key={zone} value={zone} />)}
        </datalist>
      </div>
      <p className={cn("text-xs leading-5", next === undefined ? "text-destructive" : "text-muted-foreground")}>
        {next === undefined
          ? "This schedule never runs. Use five cron fields and a time zone such as Europe/Berlin."
          : `Next run: ${waitTimeLabel(next, now)}, your time.`}
      </p>
    </>
  );
}

function AutomationEditor({ initial, projects, editing, onSave, onCancel }: {
  initial: AutomationForm;
  projects: readonly AutomationProject[];
  editing: boolean;
  onSave: (form: AutomationForm) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [now] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const change = (patch: Partial<AutomationForm>) => setForm((current) => ({ ...current, ...patch }));
  const note = KIND_NOTES[form.kind];
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await onSave(form);
    } catch (cause) {
      setError(settingsErrorMessage(cause, "Could not save the automation. Try again."));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-3 px-4 py-4">
      <Field label="Name">
        <Input autoFocus value={form.name} onChange={(event) => change({ name: event.target.value })} placeholder="Morning triage" maxLength={MAX_AUTOMATION_NAME_LENGTH} autoComplete="off" />
      </Field>
      <Field label="Prompt">
        <Textarea
          value={form.prompt}
          onChange={(event) => change({ prompt: event.target.value })}
          placeholder="Look at the open issues, and fix the smallest one."
          maxLength={MAX_AUTOMATION_PROMPT_LENGTH}
          className="max-h-64 min-h-24"
        />
      </Field>
      {editing ? null : (
        <Choice label="Project">
          <SettingsSelect
            label="Project"
            value={form.projectId}
            options={projects.map(({ projectId, repoFullName }) => ({ value: projectId, label: repoFullName }))}
            onChange={(projectId) => change({
              projectId,
              branch: projects.find((project) => project.projectId === projectId)?.defaultBranch ?? form.branch,
            })}
            className="w-56"
          />
        </Choice>
      )}
      <Choice label="Runs">
        <SettingsSelect label="Runs" value={form.kind} options={KIND_OPTIONS} onChange={(kind) => change({ kind })} className="w-56" />
      </Choice>
      {form.kind === "schedule" ? <ScheduleFields form={form} now={now} change={change} /> : null}
      {form.kind === "push" ? (
        <Field label="Branch">
          <Input value={form.branch} onChange={(event) => change({ branch: event.target.value })} autoComplete="off" spellCheck={false} />
        </Field>
      ) : null}
      {note ? <p className="text-xs leading-5 text-muted-foreground">{note}</p> : null}
      <Choice label="Works in">
        <SettingsSelect label="Works in" value={form.target} options={TARGET_OPTIONS} onChange={(target) => change({ target })} className="w-56" />
      </Choice>
      <Choice label="At most, in 24 hours">
        <SettingsSelect
          label="At most, in 24 hours"
          value={form.dailyLimit}
          options={[...new Set([...DAILY_LIMITS, form.dailyLimit])].sort((left, right) => left - right).map((value) => ({ value, label: value === 1 ? "1 run" : `${value} runs` }))}
          onChange={(dailyLimit) => change({ dailyLimit })}
        />
      </Choice>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || !formReady(form, now)}>
          {busy ? <KaelLoader /> : null}
          {editing ? "Save" : "Create automation"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
      {error ? <p role="alert" className="text-xs leading-5 text-destructive">{error}</p> : null}
    </form>
  );
}

function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-muted-foreground">{label}</span>
      <code className="min-w-0 flex-1 truncate text-foreground/85">{value}</code>
      <button
        type="button"
        aria-label={`Copy ${label.toLowerCase()}`}
        className="rounded-md p-1.5 text-muted-foreground outline-none hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true), () => undefined)}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  );
}

function WebhookDetails({ automationId, secret }: { automationId: string; secret?: string | undefined }) {
  return (
    <div className="mt-3 flex flex-col gap-1 rounded-md border border-border/60 px-3 py-2 text-xs">
      <CopyLine label="URL" value={`${window.location.origin}/api/automations/webhook/${automationId}`} />
      {secret ? <CopyLine label="Secret" value={secret} /> : null}
      <p className="leading-5 text-muted-foreground">
        {secret ? "Copy the secret now. Kael keeps only a hash of it and cannot show it again. " : null}
        Send a POST request with the header <code>Authorization: Bearer</code> and the secret.
      </p>
    </div>
  );
}

function RunRow({ run }: { run: AutomationRun }) {
  return (
    <li className="flex items-start gap-3 py-1.5">
      <span className={cn("w-14 shrink-0", run.status === "failed" ? "text-destructive" : "text-foreground/80")}>{STATUS_LABELS[run.status]}</span>
      <span className="min-w-0 flex-1 text-muted-foreground">
        {run.summary}{run.count ? `, ${run.count} times` : null}
        {run.reason ? <span className="block">{run.reason}</span> : null}
      </span>
      {run.threadId ? (
        <Link
          to="/project/$projectId/thread/$threadId"
          params={{ projectId: run.projectId, threadId: run.threadId }}
          className="shrink-0 text-foreground/80 underline-offset-4 hover:underline"
        >
          Open thread
        </Link>
      ) : null}
      <span className="w-14 shrink-0 text-right tabular-nums text-muted-foreground/70">{formatRelativeTime(run.updatedAt, { suffix: true })}</span>
    </li>
  );
}

function RunHistory({ automationId }: { automationId: string }) {
  const runs = useQuery(api.automations.runs, { automationId });
  return (
    <div className="mt-3 rounded-md border border-border/60 px-3 py-1.5 text-xs leading-5">
      {runs === undefined ? <p className="py-1 text-muted-foreground">Loading runs…</p> : null}
      {runs?.length === 0 ? <p className="py-1 text-muted-foreground">No runs yet.</p> : null}
      {runs && runs.length > 0 ? (
        <ul aria-label="Last runs" className="minimal-scrollbar max-h-64 divide-y divide-border/50 overflow-y-auto">
          {runs.map((run) => <RunRow key={run.runId} run={run} />)}
        </ul>
      ) : null}
    </div>
  );
}

function AutomationRow({ automation, project, secret, onEdit, onSecret }: {
  automation: Automation;
  project: AutomationProject | undefined;
  secret: string | undefined;
  onEdit: () => void;
  onSecret: (secret: string) => void;
}) {
  const setEnabled = useMutation(api.automations.setEnabled);
  const replaceSecret = useMutation(api.automations.replaceSecret);
  const remove = useMutation(api.automations.remove);
  const [showRuns, setShowRuns] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { automationId, name, trigger, enabled, nextRunAt, pausedReason } = automation;

  const attempt = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      setError(settingsErrorMessage(cause, "Could not change the automation. Try again."));
    } finally {
      setBusy(false);
    }
  };
  const runNow = () => attempt(async () => {
    setShowRuns(true);
    await fetchJson("/api/automations/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ automationId }),
      errorMessage: "Could not run the automation. Try again.",
    });
  });
  const newSecret = () => attempt(async () => {
    const next = webhookSecret();
    await replaceSecret({ automationId, webhookSecretHash: await hashWebhookSecret(next) });
    onSecret(next);
  });

  return (
    <div role="group" aria-label={name} className="px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <p className="truncate text-[13px] font-medium text-foreground">{name}</p>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            {triggerLine(trigger)} · {project?.repoFullName ?? "Unknown project"}
            {nextRunAt ? ` · Next ${waitTimeLabel(nextRunAt, Date.now())}` : null}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className={actionClass} disabled={busy} onClick={() => void runNow()}>
            {busy ? <KaelLoader /> : <Play className="size-3.5" aria-hidden="true" />}
            Run now
          </button>
          <Switch aria-label={`Run ${name} automatically`} checked={enabled} disabled={busy} onCheckedChange={(next) => void attempt(() => setEnabled({ automationId, enabled: next }))} />
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={busy}
              render={<button type="button" aria-label={`${name} options`} className={cn(actionClass, "w-8 justify-center px-0")} />}
            >
              <MoreHorizontal className="size-4" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="w-48 rounded-[var(--radius-xl)] p-1 shadow-lg">
              <DropdownMenuItem className={MENU_ITEM} onClick={() => setShowRuns(!showRuns)}>
                <History className={MENU_ICON} />
                {showRuns ? "Hide last runs" : "Show last runs"}
              </DropdownMenuItem>
              <DropdownMenuItem className={MENU_ITEM} onClick={onEdit}>
                <Pencil className={MENU_ICON} />
                Edit
              </DropdownMenuItem>
              {trigger.type === "webhook" ? (
                <DropdownMenuItem className={MENU_ITEM} onClick={() => void newSecret()}>
                  <Key className={MENU_ICON} />
                  Replace secret
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator className="mx-0 my-1" />
              <DropdownMenuItem className={MENU_ITEM} variant="destructive" onClick={() => setConfirming(true)}>
                <Trash className="size-3.5" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {pausedReason && !enabled ? <p role="status" className="mt-2 text-xs leading-5 text-destructive">{pausedReason}</p> : null}
      {confirming ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">Delete this automation and its run history? Its threads stay.</span>
          <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void attempt(() => remove({ automationId }))}>Delete</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
        </div>
      ) : null}
      {trigger.type === "webhook" ? <WebhookDetails automationId={automationId} secret={secret} /> : null}
      {showRuns ? <RunHistory automationId={automationId} /> : null}
      {error ? <p role="alert" className="mt-2.5 text-xs leading-5 text-destructive">{error}</p> : null}
    </div>
  );
}

export function SettingsAutomations() {
  const automations = useQuery(api.automations.list, {});
  const projects = useQuery(api.projects.list, {});
  const create = useMutation(api.automations.create);
  const update = useMutation(api.automations.update);
  const [editing, setEditing] = useState<string>();
  const [secrets, setSecrets] = useState<Readonly<Record<string, string>>>({});
  const keepSecret = (automationId: string, secret: string) => setSecrets((current) => ({ ...current, [automationId]: secret }));

  const save = async (form: AutomationForm, automation?: Automation) => {
    const { projectId, name, prompt, target, dailyLimit } = form;
    const trigger = triggerOf(form);
    const secret = trigger.type === "webhook" && automation?.trigger.type !== "webhook" ? webhookSecret() : undefined;
    const settings = { name, prompt, trigger, target, dailyLimit, ...(secret ? { webhookSecretHash: await hashWebhookSecret(secret) } : {}) };
    const automationId = automation?.automationId ?? await create({ projectId, ...settings });
    if (automation) await update({ automationId, ...settings });
    if (secret) keepSecret(automationId, secret);
    setEditing(undefined);
  };

  if (!automations || !projects) return <p className="px-1 text-xs text-muted-foreground">Loading automations…</p>;
  const creating = editing === "new";
  return (
    <div className="flex flex-col gap-3">
      <SettingsSection
        title="Your automations"
        description="Kael sends your prompt by itself, with your account, your GitHub access and your model."
        action={creating || projects.length === 0 ? null : (
          <button type="button" className={actionClass} disabled={automations.length >= MAX_AUTOMATIONS} onClick={() => setEditing("new")}>
            <Plus className="size-3.5" aria-hidden="true" />
            New automation
          </button>
        )}
      >
        {creating ? (
          <AutomationEditor initial={emptyForm(projects[0])} projects={projects} editing={false} onSave={save} onCancel={() => setEditing(undefined)} />
        ) : null}
        {automations.map((automation) => {
          const { automationId } = automation;
          const project = projects.find(({ projectId }) => projectId === automation.projectId);
          return editing === automationId ? (
            <AutomationEditor
              key={automationId}
              initial={formOf(automation, project?.defaultBranch)}
              projects={projects}
              editing
              onSave={(form) => save(form, automation)}
              onCancel={() => setEditing(undefined)}
            />
          ) : (
            <AutomationRow
              key={automationId}
              automation={automation}
              project={project}
              secret={secrets[automationId]}
              onEdit={() => setEditing(automationId)}
              onSecret={(secret) => keepSecret(automationId, secret)}
            />
          );
        })}
        {automations.length === 0 && !creating ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">
            {projects.length === 0 ? "Create a project first." : "No automations yet."}
          </p>
        ) : null}
      </SettingsSection>
      <p className="px-1 text-xs leading-5 text-muted-foreground">
        When a run cannot start, Kael tries it three times. After three such runs in a row it pauses the automation and says why here.
      </p>
    </div>
  );
}
