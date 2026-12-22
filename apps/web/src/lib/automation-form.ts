import {
  type AutomationTarget,
  type AutomationTrigger,
  DEFAULT_AUTOMATION_DAILY_LIMIT,
  nextOccurrence,
} from "@kael/shared/automation";

export const REPEATS = ["hourly", "daily", "weekdays", "weekly", "custom"] as const;
export type Repeat = (typeof REPEATS)[number];
export type AutomationKind = "schedule" | "pull_request_opened" | "push" | "webhook";

export interface AutomationForm {
  readonly projectId: string;
  readonly name: string;
  readonly prompt: string;
  readonly kind: AutomationKind;
  readonly repeat: Repeat;
  readonly time: string;
  readonly weekday: string;
  readonly cron: string;
  readonly timeZone: string;
  readonly branch: string;
  readonly target: AutomationTarget;
  readonly dailyLimit: number;
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const DAY_FIELDS = { daily: "*", weekdays: "1-5" } as const;

export const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function cronOf({ repeat, time, weekday, cron }: Pick<AutomationForm, "repeat" | "time" | "weekday" | "cron">) {
  if (repeat === "custom") return cron.trim();
  if (repeat === "hourly") return "0 * * * *";
  const [hour, minute] = time.split(":").map(Number);
  return `${minute} ${hour} * * ${repeat === "weekly" ? weekday : DAY_FIELDS[repeat]}`;
}

export function repeatOf(cron: string): Pick<AutomationForm, "repeat" | "time" | "weekday" | "cron"> {
  const custom = { repeat: "custom", time: "09:00", weekday: "1", cron } as const;
  if (cron === "0 * * * *") return { ...custom, repeat: "hourly" };
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(cron);
  if (!match) return custom;
  const [, minute = "", hour = "", days = ""] = match;
  const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
  if (days === "*") return { ...custom, repeat: "daily", time };
  return days === "1-5" ? { ...custom, repeat: "weekdays", time } : { ...custom, repeat: "weekly", time, weekday: days };
}

export function triggerOf(form: AutomationForm): AutomationTrigger {
  if (form.kind === "schedule") return { type: "schedule", cron: cronOf(form), timeZone: form.timeZone.trim() };
  if (form.kind === "webhook") return { type: "webhook" };
  return { type: "github", event: form.kind, ...(form.kind === "push" ? { branch: form.branch.trim() } : {}) };
}

export function emptyForm(project: { projectId: string; defaultBranch?: string | undefined } | undefined): AutomationForm {
  return {
    projectId: project?.projectId ?? "",
    name: "",
    prompt: "",
    kind: "schedule",
    ...repeatOf("0 9 * * 1-5"),
    timeZone: localTimeZone(),
    branch: project?.defaultBranch ?? "main",
    target: "new_thread",
    dailyLimit: DEFAULT_AUTOMATION_DAILY_LIMIT,
  };
}

export interface SavedAutomation {
  readonly projectId: string;
  readonly name: string;
  readonly prompt: string;
  readonly trigger: AutomationTrigger;
  readonly target: AutomationTarget;
  readonly dailyLimit: number;
}

export function formOf({ trigger, projectId, name, prompt, target, dailyLimit }: SavedAutomation, defaultBranch?: string): AutomationForm {
  return {
    ...emptyForm({ projectId, defaultBranch }),
    name,
    prompt,
    target,
    dailyLimit,
    kind: trigger.type === "github" ? trigger.event : trigger.type,
    ...(trigger.type === "schedule" ? { ...repeatOf(trigger.cron), timeZone: trigger.timeZone } : {}),
    ...(trigger.type === "github" && trigger.branch ? { branch: trigger.branch } : {}),
  };
}

export function nextRunOf(form: AutomationForm, now: number) {
  return form.kind === "schedule" ? nextOccurrence(cronOf(form), form.timeZone.trim(), now) : undefined;
}

export function formReady(form: AutomationForm, now: number) {
  return Boolean(form.projectId && form.name.trim() && form.prompt.trim())
    && (form.kind !== "schedule" || nextRunOf(form, now) !== undefined)
    && (form.kind !== "push" || Boolean(form.branch.trim()));
}

export function triggerLine(trigger: AutomationTrigger) {
  if (trigger.type === "webhook") return "When its webhook is called";
  if (trigger.type === "github") return trigger.event === "push" ? `When ${trigger.branch} is pushed` : "When a pull request opens";
  const { repeat, time, weekday } = repeatOf(trigger.cron);
  const when = {
    hourly: "Every hour",
    daily: `Every day at ${time}`,
    weekdays: `Weekdays at ${time}`,
    weekly: `Every ${WEEKDAYS[Number(weekday)]} at ${time}`,
    custom: trigger.cron,
  }[repeat];
  return `${when}, ${trigger.timeZone.replaceAll("_", " ")} time`;
}

export function webhookSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
