import { Cron, Result } from "effect";

export const AUTOMATION_GITHUB_EVENTS = ["pull_request_opened", "push"] as const;
export type AutomationGithubEvent = (typeof AUTOMATION_GITHUB_EVENTS)[number];

export type AutomationTrigger =
  | { type: "schedule"; cron: string; timeZone: string }
  | { type: "github"; event: AutomationGithubEvent; branch?: string }
  | { type: "webhook" };

export type AutomationTarget = "new_thread" | "one_thread";
export type AutomationRunStatus = "pending" | "started" | "failed" | "skipped";

export const MAX_AUTOMATIONS = 50;
export const MAX_AUTOMATION_NAME_LENGTH = 80;
export const MAX_AUTOMATION_PROMPT_LENGTH = 20_000;
export const MAX_AUTOMATION_CONTEXT_LENGTH = 20_000;
export const MAX_AUTOMATION_DAILY_LIMIT = 50;
export const DEFAULT_AUTOMATION_DAILY_LIMIT = 10;
export const MAX_AUTOMATION_ATTEMPTS = 3;
export const AUTOMATION_FAILURES_BEFORE_PAUSE = 3;
export const AUTOMATION_RUN_STALE = "AUTOMATION_RUN_STALE";

const CRON_FIELDS = 5;

export function nextOccurrence(cron: string, timeZone: string, after: number): number | undefined {
  const expression = cron.trim();
  if (expression.split(/\s+/).length !== CRON_FIELDS) return undefined;
  const parsed = Cron.parse(expression, timeZone);
  if (Result.isFailure(parsed)) return undefined;
  try {
    return Cron.next(parsed.success, new Date(after)).getTime();
  } catch {
    return undefined;
  }
}

export async function hashWebhookSecret(secret: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface AutomationRunRef {
  automationId: string;
  runId: string;
  name: string;
}

export function automationRunMetadata({ automationId, runId, name }: AutomationRunRef) {
  return { automation: { automationId, runId, name } };
}

export function automationRunOf(metadata: unknown): AutomationRunRef | undefined {
  const field = (value: unknown, key: string): unknown =>
    typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  const automation = field(metadata, "automation");
  const automationId = field(automation, "automationId");
  const runId = field(automation, "runId");
  const name = field(automation, "name");
  return typeof automationId === "string" && typeof runId === "string"
    ? { automationId, runId, name: typeof name === "string" ? name : "" }
    : undefined;
}
