/// <reference types="vite-plus/client" />
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import {
  AUTOMATION_FAILURES_BEFORE_PAUSE,
  automationRunMetadata,
  type AutomationTrigger,
  MAX_AUTOMATION_ATTEMPTS,
  MAX_AUTOMATION_CONTEXT_LENGTH,
} from "@kael/shared/automation";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { api, internal } from "./_generated/api";
import { RATE_LIMITS } from "./lib/rateLimits";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.*s", "!./**/*.*.*s"]);
const START = Date.parse("2026-01-05T08:30:00Z");
const MINUTE = 60_000;
const HASH = "a".repeat(64);
const DAILY: AutomationTrigger = { type: "schedule", cron: "0 9 * * *", timeZone: "UTC" };
const WEBHOOK: AutomationTrigger = { type: "webhook" };

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  for (const authorId of ["owner", "other"]) {
    await t.run((ctx) => ctx.db.insert("projects", {
      projectId: `${authorId}-project`, authorId, githubUrl: "https://github.com/acme/app", cloneUrl: "https://github.com/acme/app.git",
      repoFullName: "Acme/App", repoOwner: "Acme", repoName: "App", githubRepositoryId: 7, defaultBranch: "main",
      sandboxCacheKey: "cache", createdAt: START, updatedAt: START,
    }));
  }
  const owner = t.withIdentity({ subject: "owner" });
  const server = t.withIdentity({ issuer: MULTIBOX_SERVER_ISSUER, subject: MULTIBOX_SERVER_SUBJECT });
  const create = (settings: Partial<{ trigger: AutomationTrigger; target: "new_thread" | "one_thread"; dailyLimit: number; name: string; prompt: string }> = {}) => {
    const trigger = settings.trigger ?? DAILY;
    return owner.mutation(api.automations.create, {
      projectId: "owner-project", name: "Triage", prompt: "Look at new work", target: "new_thread", dailyLimit: 10, ...settings, trigger,
      ...(trigger.type === "webhook" ? { webhookSecretHash: HASH } : {}),
    });
  };
  const runs = (automationId: string) => owner.query(api.automations.runs, { automationId });
  const automation = async () => (await owner.query(api.automations.list, {}))[0]!;
  const startTurn = (run: { automationId: string; threadId: string }, runId: string, messageId = `message-${runId}`) =>
    owner.mutation(api.messages.createTurn, {
      projectId: "owner-project", threadId: run.threadId, assistantMessageId: `reply-${messageId}`,
      userMessage: { messageId, parts: [{ type: "text", text: "Go" }], metadata: automationRunMetadata({ automationId: run.automationId, runId, name: "Triage" }) },
    });
  const runNow = async (automationId: string) => {
    const { runId } = await owner.mutation(api.automations.runNow, { automationId });
    return { runId, prepared: (await owner.mutation(api.automations.prepareRun, { runId }))! };
  };
  const idle = (threadId: string) => t.run(async (ctx) => {
    const thread = await ctx.db.query("threads").withIndex("by_thread_id", (q) => q.eq("threadId", threadId)).unique();
    await ctx.db.patch(thread!._id, { run: undefined });
  });
  return { t, owner, server, create, runs, automation, startTurn, runNow, idle };
}

const failing = (code: string) => ({ data: expect.objectContaining({ code }) });

beforeEach(() => void vi.useFakeTimers({ now: START }));
afterEach(() => void vi.useRealTimers());

describe("saving an automation", () => {
  it("never returns the secret's hash, and refuses someone else's project or automation", async () => {
    const { t, create, automation } = await setup();
    const automationId = await create({ trigger: WEBHOOK });
    expect(JSON.stringify(await automation())).not.toContain(HASH);
    const other = t.withIdentity({ subject: "other" });
    expect(await other.query(api.automations.list, {})).toEqual([]);
    expect(await other.query(api.automations.runs, { automationId })).toEqual([]);
    await expect(other.mutation(api.automations.setEnabled, { automationId, enabled: false })).rejects.toMatchObject(failing("UNAUTHORIZED"));
    await expect(other.mutation(api.automations.runNow, { automationId })).rejects.toMatchObject(failing("UNAUTHORIZED"));
    await expect(other.mutation(api.automations.remove, { automationId })).rejects.toMatchObject(failing("UNAUTHORIZED"));
  });

  it("refuses settings that could never work", async () => {
    const { create, owner } = await setup();
    const refused = failing("INVALID_AUTOMATION");
    await expect(create({ trigger: { type: "schedule", cron: "0 0 30 2 *", timeZone: "UTC" } })).rejects.toMatchObject(refused);
    await expect(create({ trigger: { type: "schedule", cron: "0 9 * * *", timeZone: "Mars/Base" } })).rejects.toMatchObject(refused);
    await expect(create({ trigger: { type: "github", event: "push" } })).rejects.toMatchObject(refused);
    await expect(create({ dailyLimit: 0 })).rejects.toMatchObject(refused);
    await expect(create({ dailyLimit: 51 })).rejects.toMatchObject(refused);
    await expect(create({ prompt: " " })).rejects.toMatchObject(refused);
    await expect(owner.mutation(api.automations.create, {
      projectId: "owner-project", name: "Hook", prompt: "Go", target: "new_thread", dailyLimit: 1, trigger: WEBHOOK,
    })).rejects.toMatchObject(refused);
  });

  it("drops the secret when the trigger stops being a webhook", async () => {
    const { t, create, owner } = await setup();
    const automationId = await create({ trigger: WEBHOOK });
    const settings = { automationId, name: "Triage", prompt: "Go", target: "new_thread" as const, dailyLimit: 10 };
    await owner.mutation(api.automations.update, { ...settings, trigger: WEBHOOK });
    const stored = () => t.run((ctx) => ctx.db.query("automations").first());
    expect((await stored())?.webhookSecretHash).toBe(HASH);
    await owner.mutation(api.automations.update, { ...settings, trigger: DAILY });
    expect((await stored())?.webhookSecretHash).toBeUndefined();
    expect((await stored())?.nextRunAt).toBe(Date.parse("2026-01-05T09:00:00Z"));
  });
});

describe("schedules", () => {
  it("fires once when due, and a sweep that overlaps gets nothing", async () => {
    const { server, create, runs } = await setup();
    const automationId = await create();
    expect(await server.mutation(api.automations.sweep, {})).toEqual([]);
    vi.setSystemTime(START + 30 * MINUTE);
    const [first, second] = [await server.mutation(api.automations.sweep, {}), await server.mutation(api.automations.sweep, {})];
    expect(first).toMatchObject([{ authorId: "owner" }]);
    expect(second).toEqual([]);
    expect(await runs(automationId)).toMatchObject([{ status: "pending", source: "schedule" }]);
  });

  it("runs once for the times it missed, then waits for the next one", async () => {
    const { server, create, runs, automation } = await setup();
    const automationId = await create();
    vi.setSystemTime(Date.parse("2026-01-08T12:00:00Z"));
    await server.mutation(api.automations.sweep, {});
    expect(await runs(automationId)).toHaveLength(1);
    expect((await automation()).nextRunAt).toBe(Date.parse("2026-01-09T09:00:00Z"));
  });

  it("hands out a run when its task was lost, but not while a worker prepares it", async () => {
    const { owner, server, create, startTurn } = await setup();
    const { runId } = await owner.mutation(api.automations.runNow, { automationId: await create({ trigger: WEBHOOK }) });
    const swept = async (minutes: number) => {
      vi.setSystemTime(START + minutes * MINUTE);
      return (await server.mutation(api.automations.sweep, {})).map((run) => run.runId);
    };
    expect(await swept(1)).toEqual([]);
    expect(await swept(3)).toEqual([runId]);
    vi.setSystemTime(START + 5 * MINUTE);
    const prepared = (await owner.mutation(api.automations.prepareRun, { runId }))!;
    expect(await swept(14)).toEqual([]);
    expect(await swept(16)).toEqual([runId]);
    await startTurn(prepared, runId);
    vi.setSystemTime(START + 60 * MINUTE);
    expect((await server.mutation(api.automations.sweep, {})).map((run) => run.runId)).not.toContain(runId);
  });

  it("is only for the server", async () => {
    const { owner, create } = await setup();
    const automationId = await create({ trigger: WEBHOOK });
    const refused = failing("UNAUTHORIZED");
    await expect(owner.mutation(api.automations.sweep, {})).rejects.toMatchObject(refused);
    await expect(owner.query(api.automations.forGithubEvent, { repository: "acme/app", event: "push", branch: "main" })).rejects.toMatchObject(refused);
    await expect(owner.mutation(api.automations.fireGithub, { automationId, deliveryId: "d1", summary: "x" })).rejects.toMatchObject(refused);
    await expect(owner.mutation(api.automations.fireWebhook, { automationId, secretHash: HASH, deliveryKey: "k" })).rejects.toMatchObject(refused);
  });
});

describe("limits", () => {
  it("stops at the daily limit and records the skipped firings as one row", async () => {
    const { owner, create, runs } = await setup();
    const automationId = await create({ dailyLimit: 2 });
    const fire = () => owner.mutation(api.automations.runNow, { automationId });
    await fire();
    await fire();
    expect(await fire()).toMatchObject({ status: "skipped", reason: "Reached the limit of 2 runs in 24 hours." });
    await fire();
    expect((await runs(automationId)).map(({ status, count }) => [status, count])).toEqual([["skipped", 2], ["pending", undefined], ["pending", undefined]]);
    vi.setSystemTime(START + 25 * 60 * MINUTE);
    expect(await fire()).toMatchObject({ status: "pending" });
  });

  it("lets one run wait for a standing thread, and says why it skipped the rest", async () => {
    const { owner, server, create, runs, runNow, startTurn, idle } = await setup();
    const automationId = await create({ target: "one_thread" });
    const first = await runNow(automationId);
    await startTurn(first.prepared, first.runId);
    const second = await runNow(automationId);
    expect(second.prepared.threadId).toBe(first.prepared.threadId);
    await expect(startTurn(second.prepared, second.runId)).rejects.toMatchObject(failing("AGENT_RUN_ACTIVE"));
    await owner.mutation(api.automations.postponeRun, { runId: second.runId });
    expect(await owner.mutation(api.automations.runNow, { automationId })).toMatchObject({ status: "skipped", reason: "An earlier run was still waiting for the thread." });
    expect((await runs(automationId)).map(({ status }) => status)).toEqual(["skipped", "pending", "started"]);
    await idle(first.prepared.threadId);
    vi.setSystemTime(START + 3 * MINUTE);
    expect(await server.mutation(api.automations.sweep, {})).toMatchObject([{ runId: second.runId }]);
    await startTurn(second.prepared, second.runId);
    expect((await runs(automationId)).map(({ status }) => status)).toEqual(["skipped", "started", "started"]);
  });

  it("starts a new standing thread when the old one was deleted", async () => {
    const { t, create, runNow, startTurn } = await setup();
    const automationId = await create({ target: "one_thread" });
    const first = await runNow(automationId);
    await startTurn(first.prepared, first.runId);
    await t.run(async (ctx) => {
      const thread = await ctx.db.query("threads").first();
      await ctx.db.delete(thread!._id);
    });
    expect((await runNow(automationId)).prepared.threadId).not.toBe(first.prepared.threadId);
  });

  it("keeps a bounded history without forgetting runs that count toward the limit", async () => {
    const { owner, t, create } = await setup();
    const automationId = await create({ dailyLimit: 50 });
    for (let index = 0; index < 60; index += 1) {
      vi.setSystemTime(START + index * 60 * MINUTE);
      const { runId } = await owner.mutation(api.automations.runNow, { automationId });
      await t.run(async (ctx) => {
        const run = await ctx.db.query("automationRuns").withIndex("by_run_id", (q) => q.eq("runId", runId)).unique();
        await ctx.db.patch(run!._id, { status: "started", retryAt: undefined });
      });
    }
    expect(await t.run((ctx) => ctx.db.query("automationRuns").collect())).toHaveLength(51);
  });
});

describe("starting a run", () => {
  it("starts exactly one turn for a run", async () => {
    const { owner, t, create, runs, runNow, startTurn, idle } = await setup();
    const automationId = await create();
    const { runId, prepared } = await runNow(automationId);
    expect(await owner.mutation(api.automations.prepareRun, { runId })).toEqual(prepared);
    await startTurn(prepared, runId);
    expect(await runs(automationId)).toMatchObject([{ status: "started", threadId: prepared.threadId }]);
    await idle(prepared.threadId);
    await expect(startTurn(prepared, runId, "again")).rejects.toMatchObject(failing("AUTOMATION_RUN_STALE"));
    expect(await owner.mutation(api.automations.prepareRun, { runId })).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("threads").collect())).toMatchObject([{ title: "Triage", automationId }]);
  });

  it("refuses a run in another thread", async () => {
    const { owner, create, runNow, startTurn } = await setup();
    const { runId, prepared } = await runNow(await create());
    const threadId = await owner.mutation(api.threads.create, { projectId: "owner-project" });
    await expect(startTurn({ ...prepared, threadId }, runId)).rejects.toMatchObject(failing("AUTOMATION_RUN_STALE"));
  });

  it("keeps an open question, and resets the turn counts that only the user's own prompts reset", async () => {
    const { t, create, runNow, startTurn } = await setup();
    const { runId, prepared } = await runNow(await create());
    const thread = () => t.run((ctx) => ctx.db.query("threads").withIndex("by_thread_id", (q) => q.eq("threadId", prepared.threadId)).unique());
    const row = (await thread())!;
    const inputRequest = { requestId: "q1", assistantMessageId: "a0", questions: [{ question: "Which one?", options: [] }], askedAt: START };
    await t.run((ctx) => ctx.db.patch(row._id, { waitTurns: 4, subagentReportTurns: 3, inputRequest }));
    await startTurn(prepared, runId);
    expect(await thread()).toMatchObject({ waitTurns: 0, subagentReportTurns: 0, inputRequest: { requestId: "q1" } });
    expect(await t.run((ctx) => ctx.db.query("messageTexts").collect())).toEqual([]);
  });

  it("tries again after a failure, then gives up, then pauses the automation and says why", async () => {
    const { owner, server, create, runs, automation, runNow } = await setup();
    const automationId = await create();
    for (let failed = 0; failed < AUTOMATION_FAILURES_BEFORE_PAUSE; failed += 1) {
      expect(await automation()).toMatchObject({ enabled: true });
      const { runId } = await runNow(automationId);
      for (let attempts = 0; attempts < MAX_AUTOMATION_ATTEMPTS; attempts += 1) {
        expect((await runs(automationId))[0]).toMatchObject({ status: "pending" });
        const failure = { runId, messageId: "m", attempts, reason: "Add a key." };
        await owner.mutation(api.automations.failRun, failure);
        await owner.mutation(api.automations.failRun, failure);
      }
      expect((await runs(automationId))[0]).toMatchObject({ status: "failed", reason: "Add a key." });
    }
    expect(await automation()).toMatchObject({ enabled: false, pausedReason: "Paused after 3 runs in a row could not start. The last one: Add a key." });
    vi.setSystemTime(START + 48 * 60 * MINUTE);
    expect(await server.mutation(api.automations.sweep, {})).toEqual([]);
    await owner.mutation(api.automations.setEnabled, { automationId, enabled: true });
    const again = await automation();
    expect(again).toMatchObject({ enabled: true, nextRunAt: Date.parse("2026-01-07T09:00:00Z") });
    expect(again.pausedReason).toBeUndefined();
    const { runId } = await runNow(automationId);
    for (let attempts = 0; attempts < MAX_AUTOMATION_ATTEMPTS; attempts += 1) {
      await owner.mutation(api.automations.failRun, { runId, messageId: "m", attempts, reason: "Add a key." });
    }
    expect(await automation()).toMatchObject({ enabled: true });
  });

  it("puts a claimed run back when its turn never launched, but not another worker's", async () => {
    const { t, owner, server, create, startTurn, runs } = await setup();
    const automationId = await create({ trigger: { type: "github", event: "pull_request_opened" } });
    await server.mutation(api.automations.fireGithub, { automationId, deliveryId: "d1", summary: "Pull request #4 opened", context: "Title: Fix" });
    const runId = (await runs(automationId))[0]!.runId;
    const prepared = (await owner.mutation(api.automations.prepareRun, { runId }))!;
    await startTurn(prepared, runId, "mine");
    const failure = { runId, attempts: 0, reason: "No worker.", context: prepared.context };
    await owner.mutation(api.automations.failRun, { ...failure, messageId: "theirs" });
    expect((await runs(automationId))[0]).toMatchObject({ status: "started" });
    await owner.mutation(api.automations.failRun, { ...failure, messageId: "mine" });
    expect(await t.run((ctx) => ctx.db.query("automationRuns").first())).toMatchObject({ status: "pending", attempts: 1, context: "Title: Fix" });
  });

  it("skips what was waiting when the user pauses, and still runs by hand", async () => {
    const { owner, create, runs, startTurn, runNow } = await setup();
    const automationId = await create();
    const waiting = await runNow(automationId);
    await owner.mutation(api.automations.setEnabled, { automationId, enabled: false });
    expect(await runs(automationId)).toMatchObject([{ status: "skipped", reason: "Paused before it started." }]);
    await expect(startTurn(waiting.prepared, waiting.runId)).rejects.toMatchObject(failing("AUTOMATION_RUN_STALE"));
    const manual = await runNow(automationId);
    await startTurn(manual.prepared, manual.runId);
    expect((await runs(automationId))[0]).toMatchObject({ status: "started" });
  });

  it("counts new threads against the owner's limit and records why a run could not start", async () => {
    const { owner, create, runs } = await setup();
    const automationId = await create();
    for (let index = 0; index < RATE_LIMITS.threadCreate.capacity; index += 1) await owner.mutation(api.threads.create, { projectId: "owner-project" });
    const { runId } = await owner.mutation(api.automations.runNow, { automationId });
    expect(await owner.mutation(api.automations.prepareRun, { runId })).toBeNull();
    expect((await runs(automationId))[0]).toMatchObject({ status: "pending", reason: expect.stringContaining("new threads") });
  });
});

describe("GitHub events", () => {
  const push: AutomationTrigger = { type: "github", event: "push", branch: "main" };
  const lookup = { repository: "acme/app", repositoryId: 7, event: "push", branch: "main" };

  it("matches the repository, event and branch, but not a repository that took over the name", async () => {
    const { owner, server, create } = await setup();
    const automationId = await create({ trigger: push });
    const matches = (change: Partial<typeof lookup> = {}) => server.query(api.automations.forGithubEvent, { ...lookup, ...change });
    expect(await matches()).toEqual([{ automationId, authorId: "owner", ownThread: false }]);
    expect(await matches({ branch: "dev" })).toEqual([]);
    expect(await matches({ event: "pull_request_opened" })).toEqual([]);
    expect(await matches({ repositoryId: 8 })).toEqual([]);
    await owner.mutation(api.automations.setEnabled, { automationId, enabled: false });
    expect(await matches()).toEqual([]);
  });

  it("knows a branch that an automation's own thread works on", async () => {
    const { t, server, create, runNow } = await setup();
    const automationId = await create({ trigger: { type: "github", event: "pull_request_opened" } });
    await runNow(automationId);
    const branch = (await t.run((ctx) => ctx.db.query("threads").first()))!.featureBranch!;
    expect(await server.query(api.automations.forGithubEvent, { ...lookup, event: "pull_request_opened", branch })).toMatchObject([{ ownThread: true }]);
  });

  it("fires once per delivery, cuts long event text and keeps none for a refused event", async () => {
    const { t, server, create, runs } = await setup();
    const automationId = await create({ trigger: push });
    const fire = (deliveryId: string, extra: object = {}) =>
      server.mutation(api.automations.fireGithub, { automationId, deliveryId, summary: "Push to main", context: "x".repeat(30_000), ...extra });
    const first = await fire("d1");
    expect(await fire("d1")).toEqual(first);
    await fire("d2", { outcome: { status: "skipped", reason: "No write access." } });
    expect(await runs(automationId)).toHaveLength(2);
    const [stored, refused] = await t.run((ctx) => ctx.db.query("automationRuns").collect());
    expect(stored!.context).toBe(`${"x".repeat(MAX_AUTOMATION_CONTEXT_LENGTH)}\n[Cut]`);
    expect(refused!.context).toBeUndefined();
  });
});

describe("webhooks", () => {
  it("answers the same for an unknown automation, a wrong secret and an automation without a webhook", async () => {
    const { server, create } = await setup();
    const automationId = await create({ trigger: WEBHOOK });
    const scheduled = await create();
    const call = (id: string, secretHash: string) => server.mutation(api.automations.fireWebhook, { automationId: id, secretHash, deliveryKey: crypto.randomUUID() });
    expect(await call("missing", HASH)).toBeNull();
    expect(await call("missing", "0".repeat(64))).toBeNull();
    expect(await call(scheduled, "0".repeat(64))).toBeNull();
    expect(await call(automationId, "b".repeat(64))).toBeNull();
    expect(await call(automationId, "")).toBeNull();
    expect(await call(automationId, HASH)).toMatchObject({ status: "pending", authorId: "owner" });
  });

  it("fires once per delivery key, stops the old secret after a replacement, and says when it is paused", async () => {
    const { owner, server, create, runs } = await setup();
    const automationId = await create({ trigger: WEBHOOK });
    const call = (secretHash: string, deliveryKey: string) => server.mutation(api.automations.fireWebhook, { automationId, secretHash, deliveryKey });
    expect(await call(HASH, "k1")).toEqual(await call(HASH, "k1"));
    expect(await runs(automationId)).toHaveLength(1);
    await owner.mutation(api.automations.replaceSecret, { automationId, webhookSecretHash: "c".repeat(64) });
    expect(await call(HASH, "k2")).toBeNull();
    await owner.mutation(api.automations.setEnabled, { automationId, enabled: false });
    expect(await call("c".repeat(64), "k3")).toEqual({ status: "paused" });
  });

  it("limits calls per automation, counting only calls with the right secret", async () => {
    const { server, create } = await setup();
    const [automationId, second] = [await create({ trigger: WEBHOOK }), await create({ trigger: WEBHOOK })];
    const call = (id: string, secretHash = HASH) => server.mutation(api.automations.fireWebhook, { automationId: id, secretHash, deliveryKey: "same" });
    for (let index = 0; index <= RATE_LIMITS.automationWebhook.capacity; index += 1) await call(automationId, "b".repeat(64));
    for (let index = 0; index < RATE_LIMITS.automationWebhook.capacity; index += 1) await call(automationId);
    await expect(call(automationId)).rejects.toMatchObject(failing("RATE_LIMITED"));
    expect(await call(second)).toMatchObject({ status: "pending" });
  });
});

describe("deleting", () => {
  it("removes an automation with its runs and leaves its threads", async () => {
    const { t, owner, create, runNow } = await setup();
    const automationId = await create();
    await runNow(automationId);
    await owner.mutation(api.automations.remove, { automationId });
    expect(await t.run((ctx) => ctx.db.query("automations").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("automationRuns").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("threads").collect())).toHaveLength(1);
  });

  it("goes with its project", async () => {
    const { t, create, runNow } = await setup();
    await runNow(await create());
    await t.mutation(internal.projects.removeInternal, { authorId: "owner", projectId: "owner-project" });
    expect(await t.run((ctx) => ctx.db.query("automations").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("automationRuns").collect())).toEqual([]);
  });
});
