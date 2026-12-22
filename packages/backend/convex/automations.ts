import {
  MAX_AUTOMATION_DAILY_LIMIT,
  MAX_AUTOMATION_NAME_LENGTH,
  MAX_AUTOMATION_PROMPT_LENGTH,
  MAX_AUTOMATIONS,
} from "@kael/shared/automation";
import { v } from "convex/values";
import { Clock, Effect } from "effect";

import type { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { findOwnedThread, identityOrganizationId, requireOwnedProject } from "./lib/auth";
import {
  automationRunValidator,
  automationTargetValidator,
  automationTriggerValidator,
  automationValidator,
  failAutomationRun,
  findAutomation,
  findAutomationRun,
  fireAutomation,
  firedValidator,
  firingOutcomeValidator,
  githubKeyOf,
  pauseAutomation,
  postponeAutomationRun,
  scheduleAfter,
} from "./lib/automation";
import { ClientError, thrownMessage } from "./lib/errors";
import { currentUserId, dbRead, dbWrite, runMutationHandler, runQueryHandler } from "./lib/functions";
import { insertNewThread } from "./lib/newThread";
import { consumeRateLimit } from "./lib/rateLimits";
import { requireServer } from "./lib/serverIdentity";
import { MAX_BRANCH_LENGTH } from "./lib/threadWorktree";

const LISTED_RUNS = 20;
const SWEPT_ROWS = 200;
const MAX_FIRING_KEY_LENGTH = 200;
const RUN_LEASE_MS = 10 * 60_000;
const SECRET_HASH = /^[0-9a-f]{64}$/;
const NO_SECRET_HASH = "0".repeat(64);

const invalid = (message: string) => new ClientError({ code: "INVALID_AUTOMATION", message });

const requireOwnedAutomation = Effect.fnUntraced(function* (automationId: string) {
  const automation = yield* findAutomation(automationId);
  if (automation?.authorId !== (yield* currentUserId)) return yield* new ClientError({ code: "UNAUTHORIZED" });
  return automation;
});

const requireOwnedRun = Effect.fnUntraced(function* (runId: string) {
  const run = yield* findAutomationRun(runId);
  if (run?.authorId !== (yield* currentUserId)) return yield* new ClientError({ code: "UNAUTHORIZED" });
  return run;
});

const settingsArgs = {
  name: v.string(),
  prompt: v.string(),
  trigger: automationTriggerValidator,
  target: automationTargetValidator,
  dailyLimit: v.number(),
  webhookSecretHash: v.optional(v.string()),
};

interface AutomationSettings {
  name: string;
  prompt: string;
  trigger: Doc<"automations">["trigger"];
  target: Doc<"automations">["target"];
  dailyLimit: number;
  webhookSecretHash?: string;
}

const checkedSettings = Effect.fnUntraced(function* (args: AutomationSettings, project: Doc<"projects">, currentHash?: string) {
  const { trigger, target, dailyLimit } = args;
  const name = args.name.trim();
  const prompt = args.prompt.trim();
  if (!name || name.length > MAX_AUTOMATION_NAME_LENGTH) {
    return yield* invalid(`Give the automation a name of at most ${MAX_AUTOMATION_NAME_LENGTH} characters.`);
  }
  if (!prompt || prompt.length > MAX_AUTOMATION_PROMPT_LENGTH) {
    return yield* invalid(`Write a prompt of at most ${MAX_AUTOMATION_PROMPT_LENGTH.toLocaleString("en-US")} characters.`);
  }
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > MAX_AUTOMATION_DAILY_LIMIT) {
    return yield* invalid(`Allow between 1 and ${MAX_AUTOMATION_DAILY_LIMIT} runs a day.`);
  }
  if (trigger.type === "schedule" && scheduleAfter(trigger, yield* Clock.currentTimeMillis) === undefined) {
    return yield* invalid("That schedule never runs. Use five cron fields and a time zone such as Europe/Berlin.");
  }
  const branch = trigger.type === "github" && trigger.event === "push" ? trigger.branch?.trim() : undefined;
  if (trigger.type === "github" && trigger.event === "push" && (!branch || branch.length > MAX_BRANCH_LENGTH)) {
    return yield* invalid("Name the branch whose pushes start this automation.");
  }
  const webhookSecretHash = trigger.type === "webhook" ? args.webhookSecretHash ?? currentHash : undefined;
  if (trigger.type === "webhook" && !SECRET_HASH.test(webhookSecretHash ?? "")) return yield* invalid("A webhook needs a secret.");
  return {
    name,
    prompt,
    target,
    dailyLimit,
    trigger: trigger.type === "github" ? { type: trigger.type, event: trigger.event, ...(branch ? { branch } : {}) } : trigger,
    githubKey: trigger.type === "github" ? githubKeyOf(project.repoFullName, trigger.event) : undefined,
    webhookSecretHash,
  };
});

export const list = query({
  args: {},
  returns: v.array(automationValidator.omit("authorId", "organizationId", "githubKey", "webhookSecretHash", "enabledAt")),
  handler: (ctx) => runQueryHandler(ctx, Effect.gen(function* () {
    const authorId = yield* currentUserId;
    const automations = yield* dbRead((db) => db.query("automations").withIndex("by_author", (q) => q.eq("authorId", authorId)).collect());
    return automations.map(({
      _id, _creationTime, authorId: _author, organizationId: _organization, githubKey: _key, webhookSecretHash: _hash, enabledAt: _enabled, ...automation
    }) => automation);
  })),
});

export const runs = query({
  args: { automationId: v.string() },
  returns: v.array(automationRunValidator.pick("runId", "projectId", "source", "summary", "status", "reason", "count", "threadId", "createdAt", "updatedAt")),
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    const authorId = yield* currentUserId;
    const automation = yield* findAutomation(args.automationId);
    if (automation?.authorId !== authorId) return [];
    const rows = yield* dbRead((db) => db
      .query("automationRuns")
      .withIndex("by_automation_created", (q) => q.eq("automationId", args.automationId))
      .order("desc")
      .take(LISTED_RUNS));
    const threadIds = [...new Set(rows.flatMap(({ threadId }) => threadId ?? []))];
    const threads = yield* Effect.forEach(threadIds, (threadId) => findOwnedThread(threadId, authorId), { concurrency: "unbounded" });
    return rows.map(({ runId, projectId, source, summary, status, reason, count, threadId, createdAt, updatedAt }) => ({
      runId, projectId, source, summary, status, reason, count, createdAt, updatedAt,
      threadId: threads.some((thread) => thread?.threadId === threadId) ? threadId : undefined,
    }));
  })),
});

export const create = mutation({
  args: { projectId: v.string(), ...settingsArgs },
  returns: v.string(),
  handler: (ctx, { projectId, ...args }) => runMutationHandler(ctx, Effect.gen(function* () {
    const authorId = yield* currentUserId;
    const project = yield* requireOwnedProject(projectId, authorId);
    const owned = yield* dbRead((db) => db.query("automations").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(MAX_AUTOMATIONS));
    if (owned.length >= MAX_AUTOMATIONS) return yield* invalid(`You can have ${MAX_AUTOMATIONS} automations. Delete one first.`);
    const settings = yield* checkedSettings(args, project);
    const organizationId = yield* identityOrganizationId;
    const now = yield* Clock.currentTimeMillis;
    const automationId = crypto.randomUUID();
    yield* dbWrite((db) => db.insert("automations", {
      automationId,
      authorId,
      ...(organizationId ? { organizationId } : {}),
      projectId,
      ...settings,
      enabled: true,
      enabledAt: now,
      nextRunAt: scheduleAfter(settings.trigger, now),
      createdAt: now,
      updatedAt: now,
    }));
    return automationId;
  })),
});

export const update = mutation({
  args: { automationId: v.string(), ...settingsArgs },
  returns: v.null(),
  handler: (ctx, { automationId, ...args }) => runMutationHandler(ctx, Effect.gen(function* () {
    const automation = yield* requireOwnedAutomation(automationId);
    const project = yield* requireOwnedProject(automation.projectId, automation.authorId);
    const settings = yield* checkedSettings(args, project, automation.webhookSecretHash);
    const now = yield* Clock.currentTimeMillis;
    yield* dbWrite((db) => db.patch(automation._id, {
      ...settings,
      ...(settings.target === "new_thread" ? { threadId: undefined } : {}),
      nextRunAt: automation.enabled ? scheduleAfter(settings.trigger, now) : undefined,
      updatedAt: now,
    }));
    return null;
  })),
});

export const setEnabled = mutation({
  args: { automationId: v.string(), enabled: v.boolean() },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const automation = yield* requireOwnedAutomation(args.automationId);
    if (automation.enabled === args.enabled) return null;
    if (!args.enabled) {
      yield* pauseAutomation(automation);
      return null;
    }
    const now = yield* Clock.currentTimeMillis;
    yield* dbWrite((db) => db.patch(automation._id, {
      enabled: true, enabledAt: now, pausedReason: undefined, nextRunAt: scheduleAfter(automation.trigger, now),
    }));
    return null;
  })),
});

export const replaceSecret = mutation({
  args: { automationId: v.string(), webhookSecretHash: v.string() },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const automation = yield* requireOwnedAutomation(args.automationId);
    if (automation.trigger.type !== "webhook" || !SECRET_HASH.test(args.webhookSecretHash)) return yield* invalid("A webhook needs a secret.");
    yield* dbWrite((db) => db.patch(automation._id, { webhookSecretHash: args.webhookSecretHash }));
    return null;
  })),
});

export const remove = mutation({
  args: { automationId: v.string() },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const automation = yield* requireOwnedAutomation(args.automationId);
    const rows = yield* dbRead((db) => db
      .query("automationRuns")
      .withIndex("by_automation_created", (q) => q.eq("automationId", args.automationId))
      .collect());
    yield* Effect.forEach([...rows, automation], (row) => dbWrite((db) => db.delete(row._id)), { discard: true });
    return null;
  })),
});

export const runNow = mutation({
  args: { automationId: v.string() },
  returns: firedValidator,
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const automation = yield* requireOwnedAutomation(args.automationId);
    return yield* fireAutomation(automation, { key: `manual:${crypto.randomUUID()}`, source: "manual", summary: "Started by hand" });
  })),
});

export const prepareRun = mutation({
  args: { runId: v.string() },
  returns: v.union(v.null(), v.object({
    automationId: v.string(),
    projectId: v.string(),
    threadId: v.string(),
    name: v.string(),
    prompt: v.string(),
    summary: v.string(),
    context: v.optional(v.string()),
    attempts: v.number(),
  })),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const run = yield* requireOwnedRun(args.runId);
    const automation = yield* findAutomation(run.automationId);
    if (run.status !== "pending" || !automation) return null;
    const { automationId, authorId, projectId, name, prompt } = automation;
    const standing = automation.target === "one_thread" ? automation.threadId : undefined;
    const existing = run.threadId ?? standing;
    let threadId = existing && (yield* findOwnedThread(existing, authorId)) ? existing : undefined;
    if (!threadId) {
      const created = yield* Effect.result(Effect.gen(function* () {
        const project = yield* requireOwnedProject(projectId, authorId);
        yield* consumeRateLimit("threadCreate", authorId);
        return yield* insertNewThread(authorId, project, {
          title: run.source === "github" ? `${name}: ${run.summary}` : name,
          automationId,
        });
      }));
      if (created._tag === "Failure") {
        yield* failAutomationRun(run, thrownMessage(created.failure));
        return null;
      }
      threadId = created.success;
    }
    const now = yield* Clock.currentTimeMillis;
    yield* dbWrite((db) => db.patch(run._id, { threadId, retryAt: now + RUN_LEASE_MS }));
    if (automation.target === "one_thread" && automation.threadId !== threadId) {
      yield* dbWrite((db) => db.patch(automation._id, { threadId }));
    }
    return {
      automationId, projectId, threadId, name, prompt,
      summary: run.summary,
      ...(run.context ? { context: run.context } : {}),
      attempts: run.attempts,
    };
  })),
});

export const postponeRun = mutation({
  args: { runId: v.string() },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const run = yield* requireOwnedRun(args.runId);
    if (run.status === "pending") yield* postponeAutomationRun(run, "Waiting for the thread to finish its current turn.");
    return null;
  })),
});

export const failRun = mutation({
  args: { runId: v.string(), messageId: v.string(), attempts: v.number(), reason: v.string(), context: v.optional(v.string()) },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const run = yield* requireOwnedRun(args.runId);
    const unstarted = run.status === "pending" || (run.status === "started" && run.messageId === args.messageId);
    if (unstarted && run.attempts === args.attempts) yield* failAutomationRun(run, args.reason, args.context);
    return null;
  })),
});

const runOwnerValidator = v.object({ runId: v.string(), authorId: v.string(), organizationId: v.optional(v.string()) });

const runOwner = ({ runId, authorId, organizationId }: Pick<Doc<"automationRuns">, "runId" | "authorId" | "organizationId">) =>
  ({ runId, authorId, ...(organizationId ? { organizationId } : {}) });

export const sweep = mutation({
  args: {},
  returns: v.array(runOwnerValidator),
  handler: (ctx) => runMutationHandler(ctx, Effect.gen(function* () {
    yield* requireServer;
    const now = yield* Clock.currentTimeMillis;
    const due = yield* dbRead((db) => db
      .query("automations")
      .withIndex("by_next_run", (q) => q.gte("nextRunAt", 0).lte("nextRunAt", now))
      .take(SWEPT_ROWS));
    yield* Effect.forEach(due, Effect.fnUntraced(function* (automation) {
      const nextRunAt = scheduleAfter(automation.trigger, now);
      yield* fireAutomation(automation, { key: `schedule:${automation.nextRunAt}`, source: "schedule", summary: "On schedule" });
      yield* nextRunAt === undefined
        ? pauseAutomation(automation, "Paused because its schedule has no next time.")
        : dbWrite((db) => db.patch(automation._id, { nextRunAt }));
    }), { discard: true });
    const pending = yield* dbRead((db) => db
      .query("automationRuns")
      .withIndex("by_retry", (q) => q.gte("retryAt", 0).lte("retryAt", now))
      .take(SWEPT_ROWS));
    yield* Effect.forEach(pending, (run) => dbWrite((db) => db.patch(run._id, { retryAt: now + RUN_LEASE_MS })), { discard: true });
    return pending.map(runOwner);
  })),
});

export const forGithubEvent = query({
  args: {
    repository: v.string(),
    repositoryId: v.optional(v.number()),
    event: v.string(),
    branch: v.string(),
  },
  returns: v.array(v.object({
    automationId: v.string(),
    authorId: v.string(),
    organizationId: v.optional(v.string()),
    ownThread: v.boolean(),
  })),
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    yield* requireServer;
    const matching = yield* dbRead((db) => db
      .query("automations")
      .withIndex("by_github_key", (q) => q.eq("githubKey", githubKeyOf(args.repository, args.event)))
      .collect());
    const wanted = matching.filter(({ enabled, trigger }) =>
      enabled && trigger.type === "github" && (trigger.branch === undefined || trigger.branch === args.branch));
    const found = yield* Effect.forEach(wanted, Effect.fnUntraced(function* ({ automationId, authorId, organizationId, projectId }) {
      const project = yield* dbRead((db) => db.query("projects").withIndex("by_project_id", (q) => q.eq("projectId", projectId)).unique());
      const replaced = project?.githubRepositoryId !== undefined && args.repositoryId !== undefined && project.githubRepositoryId !== args.repositoryId;
      if (!project || replaced) return [];
      const threads = yield* dbRead((db) => db
        .query("threads")
        .withIndex("by_author_project_feature_branch", (q) =>
          q.eq("authorId", authorId).eq("projectId", projectId).eq("featureBranch", args.branch))
        .collect());
      return [{
        automationId,
        authorId,
        ...(organizationId ? { organizationId } : {}),
        ownThread: threads.some((thread) => thread.automationId !== undefined),
      }];
    }), { concurrency: "unbounded" });
    return found.flat();
  })),
});

const firedRunValidator = v.object({ ...firedValidator.fields, ...runOwnerValidator.fields });

export const fireGithub = mutation({
  args: {
    automationId: v.string(),
    deliveryId: v.string(),
    summary: v.string(),
    context: v.optional(v.string()),
    outcome: v.optional(firingOutcomeValidator),
  },
  returns: v.union(v.null(), firedRunValidator),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    yield* requireServer;
    const automation = yield* findAutomation(args.automationId);
    if (!automation?.enabled || automation.trigger.type !== "github") return null;
    const { deliveryId, summary, context, outcome } = args;
    const fired = yield* fireAutomation(automation, { key: `github:${deliveryId}`, source: "github", summary, context, outcome });
    return { ...fired, ...runOwner({ ...automation, ...fired }) };
  })),
});

function sameHash(left: string, right: string) {
  let difference = left.length ^ right.length;
  for (let index = 0; index < NO_SECRET_HASH.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export const fireWebhook = mutation({
  args: { automationId: v.string(), secretHash: v.string(), deliveryKey: v.string(), context: v.optional(v.string()) },
  returns: v.union(v.null(), v.object({ status: v.literal("paused") }), firedRunValidator),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    yield* requireServer;
    const automation = yield* findAutomation(args.automationId);
    const stored = automation?.trigger.type === "webhook" ? automation.webhookSecretHash : undefined;
    const matches = sameHash(stored ?? NO_SECRET_HASH, args.secretHash);
    if (!automation || !stored || !matches) return null;
    yield* consumeRateLimit("automationWebhook", automation.automationId);
    if (!automation.enabled) return { status: "paused" as const };
    const fired = yield* fireAutomation(automation, {
      key: `webhook:${args.deliveryKey.slice(0, MAX_FIRING_KEY_LENGTH)}`,
      source: "webhook",
      summary: "Webhook call",
      context: args.context,
    });
    return { ...fired, ...runOwner({ ...automation, ...fired }) };
  })),
});
