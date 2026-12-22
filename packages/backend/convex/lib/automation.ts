import {
  AUTOMATION_FAILURES_BEFORE_PAUSE,
  MAX_AUTOMATION_ATTEMPTS,
  MAX_AUTOMATION_CONTEXT_LENGTH,
  nextOccurrence,
} from "@kael/shared/automation";
import { v } from "convex/values";
import { Clock, Effect } from "effect";

import type { Doc } from "../_generated/dataModel";
import { boundedError } from "./errors";
import { dbRead, dbWrite } from "./functions";

const DAY_MS = 24 * 60 * 60_000;
const RETRY_MS = 2 * 60_000;
const KEPT_RUNS = 50;

export const automationTriggerValidator = v.union(
  v.object({ type: v.literal("schedule"), cron: v.string(), timeZone: v.string() }),
  v.object({
    type: v.literal("github"),
    event: v.union(v.literal("pull_request_opened"), v.literal("push")),
    branch: v.optional(v.string()),
  }),
  v.object({ type: v.literal("webhook") }),
);

export const automationTargetValidator = v.union(v.literal("new_thread"), v.literal("one_thread"));

export const automationValidator = v.object({
  automationId: v.string(),
  authorId: v.string(),
  organizationId: v.optional(v.string()),
  projectId: v.string(),
  name: v.string(),
  prompt: v.string(),
  trigger: automationTriggerValidator,
  target: automationTargetValidator,
  threadId: v.optional(v.string()),
  dailyLimit: v.number(),
  enabled: v.boolean(),
  enabledAt: v.number(),
  pausedReason: v.optional(v.string()),
  nextRunAt: v.optional(v.number()),
  githubKey: v.optional(v.string()),
  webhookSecretHash: v.optional(v.string()),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const automationRunSourceValidator = v.union(
  v.literal("schedule"),
  v.literal("github"),
  v.literal("webhook"),
  v.literal("manual"),
);

export const automationRunStatusValidator = v.union(
  v.literal("pending"),
  v.literal("started"),
  v.literal("failed"),
  v.literal("skipped"),
);

export const automationRunValidator = v.object({
  runId: v.string(),
  automationId: v.string(),
  authorId: v.string(),
  organizationId: v.optional(v.string()),
  projectId: v.string(),
  firingKey: v.string(),
  source: automationRunSourceValidator,
  summary: v.string(),
  context: v.optional(v.string()),
  status: automationRunStatusValidator,
  reason: v.optional(v.string()),
  count: v.optional(v.number()),
  threadId: v.optional(v.string()),
  messageId: v.optional(v.string()),
  attempts: v.number(),
  retryAt: v.optional(v.number()),
  createdAt: v.number(),
  updatedAt: v.number(),
});

type Automation = Doc<"automations">;
type AutomationRun = Doc<"automationRuns">;

export const firingOutcomeValidator = v.object({
  status: v.union(v.literal("skipped"), v.literal("failed")),
  reason: v.string(),
});

export const firedValidator = v.object({
  runId: v.string(),
  status: automationRunStatusValidator,
  reason: v.optional(v.string()),
});

export interface Firing {
  readonly key: string;
  readonly source: AutomationRun["source"];
  readonly summary: string;
  readonly context?: string | undefined;
  readonly outcome?: { readonly status: "skipped" | "failed"; readonly reason: string } | undefined;
}

export const githubKeyOf = (repository: string, event: string) => `${repository.toLowerCase()}:${event}`;

export const findAutomation = (automationId: string) =>
  dbRead((db) => db.query("automations").withIndex("by_automation_id", (q) => q.eq("automationId", automationId)).unique());

export const findAutomationRun = (runId: string) =>
  dbRead((db) => db.query("automationRuns").withIndex("by_run_id", (q) => q.eq("runId", runId)).unique());

const runsOf = (automationId: string) => dbRead((db) => db
  .query("automationRuns")
  .withIndex("by_automation_created", (q) => q.eq("automationId", automationId))
  .order("desc")
  .collect());

export const skipPendingRuns = Effect.fnUntraced(function* (automationId: string, reason: string) {
  const updatedAt = yield* Clock.currentTimeMillis;
  const runs = yield* runsOf(automationId);
  yield* Effect.forEach(runs.filter(({ status }) => status === "pending"), (run) =>
    dbWrite((db) => db.patch(run._id, { status: "skipped", reason, context: undefined, retryAt: undefined, updatedAt })), { discard: true });
});

export const pauseAutomation = Effect.fnUntraced(function* (automation: Automation, pausedReason?: string) {
  yield* skipPendingRuns(automation.automationId, "Paused before it started.");
  yield* dbWrite((db) => db.patch(automation._id, { enabled: false, nextRunAt: undefined, pausedReason }));
});

const pauseWhenFailing = Effect.fnUntraced(function* (automationId: string, reason: string) {
  const automation = yield* findAutomation(automationId);
  if (!automation?.enabled) return;
  const finished = (yield* runsOf(automationId))
    .filter((run) => run.createdAt >= automation.enabledAt && (run.status === "started" || run.status === "failed"))
    .slice(0, AUTOMATION_FAILURES_BEFORE_PAUSE);
  if (finished.length < AUTOMATION_FAILURES_BEFORE_PAUSE || finished.some(({ status }) => status === "started")) return;
  yield* pauseAutomation(automation, `Paused after ${AUTOMATION_FAILURES_BEFORE_PAUSE} runs in a row could not start. The last one: ${reason}`);
});

function blockedBy(automation: Automation, runs: ReadonlyArray<AutomationRun>, now: number): Firing["outcome"] {
  const recent = runs.filter(({ status, createdAt }) => status !== "skipped" && createdAt > now - DAY_MS);
  if (recent.length >= automation.dailyLimit) {
    return { status: "skipped", reason: `Reached the limit of ${automation.dailyLimit} ${automation.dailyLimit === 1 ? "run" : "runs"} in 24 hours.` };
  }
  return automation.target === "one_thread" && runs.some(({ status }) => status === "pending")
    ? { status: "skipped", reason: "An earlier run was still waiting for the thread." }
    : undefined;
}

function cutContext(context: string) {
  return context.length > MAX_AUTOMATION_CONTEXT_LENGTH ? `${context.slice(0, MAX_AUTOMATION_CONTEXT_LENGTH)}\n[Cut]` : context;
}

export const fireAutomation = Effect.fnUntraced(function* (automation: Automation, firing: Firing) {
  const { automationId } = automation;
  const seen = yield* dbRead((db) => db
    .query("automationRuns")
    .withIndex("by_firing", (q) => q.eq("automationId", automationId).eq("firingKey", firing.key))
    .first());
  if (seen) return { runId: seen.runId, status: seen.status, ...(seen.reason ? { reason: seen.reason } : {}) };

  const now = yield* Clock.currentTimeMillis;
  const runs = yield* runsOf(automationId);
  const outcome = firing.outcome ?? blockedBy(automation, runs, now);
  const status: AutomationRun["status"] = outcome?.status ?? "pending";
  const reason = outcome && boundedError(outcome.reason);
  const [latest] = runs;
  if (status === "skipped" && latest?.status === "skipped" && latest.reason === reason) {
    yield* dbWrite((db) => db.patch(latest._id, {
      firingKey: firing.key, source: firing.source, summary: firing.summary, count: (latest.count ?? 1) + 1, updatedAt: now,
    }));
    return { runId: latest.runId, status, reason };
  }

  const runId = crypto.randomUUID();
  yield* dbWrite((db) => db.insert("automationRuns", {
    runId,
    automationId,
    authorId: automation.authorId,
    ...(automation.organizationId ? { organizationId: automation.organizationId } : {}),
    projectId: automation.projectId,
    firingKey: firing.key,
    source: firing.source,
    summary: firing.summary,
    status,
    attempts: 0,
    ...(reason ? { reason } : {}),
    ...(status === "pending" ? { retryAt: firing.source === "schedule" ? now : now + RETRY_MS, ...(firing.context ? { context: cutContext(firing.context) } : {}) } : {}),
    createdAt: now,
    updatedAt: now,
  }));
  const skipped = runs.filter((run) => run.status === "skipped").slice(KEPT_RUNS);
  const ran = runs.filter((run) => run.status !== "skipped").slice(KEPT_RUNS).filter((run) => run.status !== "pending");
  yield* Effect.forEach([...skipped, ...ran], (run) => dbWrite((db) => db.delete(run._id)), { discard: true });
  if (status === "failed" && reason) yield* pauseWhenFailing(automationId, reason);
  return { runId, status, ...(reason ? { reason } : {}) };
});

export const pendingAutomationRun = Effect.fnUntraced(function* (runId: string, thread: Doc<"threads">) {
  const run = yield* findAutomationRun(runId);
  return run?.status === "pending" && run.authorId === thread.authorId && run.threadId === thread.threadId ? run : null;
});

export const claimAutomationRun = Effect.fnUntraced(function* (run: AutomationRun, messageId: string) {
  const updatedAt = yield* Clock.currentTimeMillis;
  yield* dbWrite((db) => db.patch(run._id, {
    status: "started", messageId, reason: undefined, context: undefined, retryAt: undefined, updatedAt,
  }));
});

export const postponeAutomationRun = Effect.fnUntraced(function* (run: AutomationRun, reason: string) {
  const now = yield* Clock.currentTimeMillis;
  yield* dbWrite((db) => db.patch(run._id, { reason, retryAt: now + RETRY_MS, updatedAt: now }));
});

export const failAutomationRun = Effect.fnUntraced(function* (run: AutomationRun, message: string, context = run.context) {
  const now = yield* Clock.currentTimeMillis;
  const reason = boundedError(message);
  const attempts = run.attempts + 1;
  const automation = yield* findAutomation(run.automationId);
  const retry = automation?.enabled !== false || run.source === "manual";
  if (attempts < MAX_AUTOMATION_ATTEMPTS && retry) {
    yield* dbWrite((db) => db.patch(run._id, {
      status: "pending", reason, attempts, context, messageId: undefined, retryAt: now + RETRY_MS, updatedAt: now,
    }));
    return;
  }
  yield* dbWrite((db) => db.patch(run._id, {
    status: "failed", reason, attempts, context: undefined, messageId: undefined, retryAt: undefined, updatedAt: now,
  }));
  yield* pauseWhenFailing(run.automationId, reason);
});

export const scheduleAfter = (trigger: Automation["trigger"], after: number) =>
  trigger.type === "schedule" ? nextOccurrence(trigger.cron, trigger.timeZone, after) : undefined;
