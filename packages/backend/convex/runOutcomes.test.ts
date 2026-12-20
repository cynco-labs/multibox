import { getFunctionName } from "convex/server";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./lib/rateLimits", () => import("./lib/rateLimits.test-helper"));

import { hashAgentPersistenceToken } from "./lib/agentPersistence";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { RUN_OUTCOME_PRUNE_BATCH, RUN_OUTCOME_RETENTION_MS } from "./lib/runOutcomes";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";
import { createTurn } from "./messages";
import { pruneInternal, recent } from "./runOutcomes";
import { draft, place } from "./subagents";
import {
  handOverRunFromAgentInternal,
  markRunFinished,
  markRunFinishedFromAgentInternal,
  markRunStarted,
  recordAgentRunIssue,
  recordAgentRunIssueFromAgentInternal,
  stopActiveTurn,
} from "./threads";

const MINUTE = 60_000;

const clientFinish = handlerOf(markRunFinished);
const clientFail = handlerOf(recordAgentRunIssue);
const agentFinish = handlerOf(markRunFinishedFromAgentInternal);
const agentFail = handlerOf(recordAgentRunIssueFromAgentInternal);
const turn = handlerOf(createTurn);
const started = handlerOf(markRunStarted);

const reply = (threadId: string) => `reply-${threadId}`;
const running = (threadId: string, runId: string) => ({ status: "running", runId, assistantMessageId: reply(threadId) });

async function context(threads: Array<Record<string, unknown>>) {
  const tokenHash = await Effect.runPromise(hashAgentPersistenceToken("token"));
  const { db, rows } = fakeDb({
    projects: [{ projectId: "p1", authorId: "owner", repoFullName: "acme/app", defaultBranch: "main" }],
    threads: threads.map((thread) => ({ projectId: "p1", authorId: "owner", ...thread })),
    messages: threads.map(({ threadId }) => ({
      messageId: reply(String(threadId)), threadId, projectId: "p1", authorId: "owner", role: "assistant", agentPersistenceTokenHash: tokenHash,
    })),
  });
  const ctx = { db, auth: { getUserIdentity: async () => ({ subject: "owner", org_id: "org-1" }) } };
  const outcomes = () => rows("runOutcomes").map(({ outcome, threadId }) => ({ outcome, threadId }));
  const thread = (threadId: string) => rows("threads").find((row) => row.threadId === threadId)!;
  return { ctx, rows, tokenHash, outcomes, thread };
}

describe("run outcomes", () => {
  it("records a run once, however many times its end is reported, and keeps no user id", async () => {
    const { ctx, rows, tokenHash, outcomes } = await context([{ threadId: "t1", run: running("t1", "run-1") }]);
    const agent = { threadId: "t1", assistantMessageId: reply("t1"), tokenHash };

    await agentFinish(ctx, { ...agent, runId: "run-1", outcome: "succeeded" });
    await clientFinish(ctx, { threadId: "t1", runId: "run-1" });
    await clientFail(ctx, { threadId: "t1", issue: { runId: "run-1", message: "Worker gone", occurredAt: 1 } });

    expect(outcomes()).toEqual([{ outcome: "succeeded", threadId: "t1" }]);
    expect(rows("runOutcomes")[0]).toEqual({
      _id: expect.any(String), _creationTime: expect.any(Number), outcome: "succeeded", threadId: "t1", at: expect.any(Number),
    });
  });

  it("records a failure once when the worker and the client both report it", async () => {
    const { ctx, tokenHash, outcomes } = await context([{ threadId: "t1", run: running("t1", "run-1") }]);
    const issue = { runId: "run-1", message: "Model key revoked", occurredAt: 1 };

    await agentFail(ctx, { threadId: "t1", assistantMessageId: reply("t1"), tokenHash, issue });
    await clientFail(ctx, { threadId: "t1", issue, assistantMessageId: reply("t1") });
    await clientFinish(ctx, { threadId: "t1", runId: "run-1" });

    expect(outcomes()).toEqual([{ outcome: "failed", threadId: "t1" }]);
  });

  it("counts a run the user stopped as cancelled, whatever its worker reports", async () => {
    const { ctx, tokenHash, outcomes } = await context([{ threadId: "t1", run: running("t1", "run-1") }]);
    await handlerOf(stopActiveTurn)(ctx, { threadId: "t1", runId: "run-1" });
    await agentFinish(ctx, { threadId: "t1", assistantMessageId: reply("t1"), tokenHash, runId: "run-1", outcome: "failed" });
    expect(outcomes()).toEqual([{ outcome: "cancelled", threadId: "t1" }]);
  });

  it("counts a turn that moved to a new worker once, when its last worker ends it", async () => {
    const { ctx, tokenHash, outcomes } = await context([{ threadId: "t1", run: running("t1", "run-1") }]);
    const agent = { threadId: "t1", assistantMessageId: reply("t1"), tokenHash };
    await handlerOf(handOverRunFromAgentInternal)(ctx, { ...agent, fromRunId: "run-1", toRunId: "run-2" });
    await agentFinish(ctx, { ...agent, runId: "run-1", outcome: "succeeded" });
    expect(outcomes()).toEqual([]);

    await agentFinish(ctx, { ...agent, runId: "run-2", outcome: "succeeded" });
    expect(outcomes()).toEqual([{ outcome: "succeeded", threadId: "t1" }]);
  });

  it("counts a run that failed before its start was recorded", async () => {
    const { ctx, outcomes } = await context([{
      threadId: "t1", lastRun: { runId: "run-old" }, run: { status: "queued", assistantMessageId: "assistant-2", expiresAt: Date.now() + MINUTE },
    }]);
    await clientFail(ctx, { threadId: "t1", issue: { runId: "run-2", message: "Could not start", occurredAt: 1 }, assistantMessageId: "assistant-2" });
    expect(outcomes()).toEqual([{ outcome: "failed", threadId: "t1" }]);
  });

  it("counts runs on side threads, Pilot crew threads, and Pilot wakes that could not launch, each once", async () => {
    const { ctx, tokenHash, outcomes } = await context([
      { threadId: "main", sandboxId: "machine-main" },
      { threadId: "side", parentThreadId: "main", run: running("side", "run-side") },
      { threadId: "pilot", pilot: { name: "Mobile", face: "scholar", automaticTurns: 0 }, lastRun: { runId: "run-9" } },
      { threadId: "crew", pilotThreadId: "pilot", run: running("crew", "run-crew") },
    ]);
    await agentFinish(ctx, { threadId: "side", assistantMessageId: reply("side"), tokenHash, runId: "run-side", outcome: "succeeded" });
    await agentFinish(ctx, { threadId: "crew", assistantMessageId: reply("crew"), tokenHash, runId: "run-crew", outcome: "failed" });
    const wake = (runId: string) =>
      clientFail(ctx, { threadId: "pilot", neverLaunched: true, issue: { runId, message: "Could not start", occurredAt: 1 } });
    await wake("pilot-wake-1");
    await wake("pilot-wake-1");
    await wake("pilot-wake-2");

    expect(outcomes()).toEqual([
      { outcome: "succeeded", threadId: "side" },
      { outcome: "failed", threadId: "crew" },
      { outcome: "failed", threadId: "pilot" },
      { outcome: "failed", threadId: "pilot" },
    ]);
  });

  it("counts a subagent's run once", async () => {
    const { ctx, tokenHash, outcomes } = await context([{
      threadId: "parent", agentProvider: "openai", agentModel: "gpt-6.2-sol", sandboxId: "machine-parent",
      baseBranch: "main", featureBranch: "multibox/ship-search",
    }]);
    const child = await handlerOf(draft)(ctx, { parentThreadId: "parent", title: "Write tests", prompt: "Please write tests." }) as { threadId: string };
    await handlerOf(place)(ctx, { threadId: child.threadId, placement: "shared" });
    await turn(ctx, {
      projectId: "p1", threadId: child.threadId, assistantMessageId: "assistant-child", agentPersistenceTokenHash: tokenHash,
      userMessage: { messageId: "user-child", parts: [{ type: "text", text: "Go" }] },
    });
    await started(ctx, { threadId: child.threadId, runId: "run-child", assistantMessageId: "assistant-child" });
    await agentFinish(ctx, { threadId: child.threadId, assistantMessageId: "assistant-child", tokenHash, runId: "run-child", outcome: "succeeded" });
    await clientFinish(ctx, { threadId: child.threadId, runId: "run-child" });

    expect(outcomes()).toEqual([{ outcome: "succeeded", threadId: child.threadId }]);
  });
});

describe("recent run outcomes", () => {
  const as = (identity: Record<string, unknown>) => (db: unknown) => ({ db, auth: { getUserIdentity: async () => identity } });
  const server = as({ issuer: MULTIBOX_SERVER_ISSUER, subject: MULTIBOX_SERVER_SUBJECT });

  it("counts the last hour's outcomes per kind and the threads with a failed run", async () => {
    const now = Date.now();
    const { db } = fakeDb({
      runOutcomes: [
        { outcome: "failed", threadId: "t1", at: now - 61 * MINUTE },
        { outcome: "succeeded", threadId: "t9", at: now - 61 * MINUTE },
        { outcome: "failed", threadId: "t1", at: now - 59 * MINUTE },
        { outcome: "failed", threadId: "t1", at: now - 5 * MINUTE },
        { outcome: "failed", threadId: "t2", at: now - MINUTE },
        { outcome: "succeeded", threadId: "t3", at: now - MINUTE },
        { outcome: "cancelled", threadId: "t4", at: now - MINUTE },
      ],
    });
    expect(await handlerOf(recent)(server(db), {})).toEqual({ succeeded: 1, failed: 3, cancelled: 1, failedThreads: 2 });
  });

  it("answers only the server", async () => {
    const { db } = fakeDb();
    await expect(handlerOf(recent)(as({ subject: "owner" })(db), {})).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    await expect(handlerOf(recent)(as({ issuer: MULTIBOX_SERVER_ISSUER, subject: "owner" })(db), {}))
      .rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
  });
});

describe("pruning run outcomes", () => {
  const prune = async (seed: Array<Record<string, unknown>>) => {
    const { db, rows } = fakeDb({ runOutcomes: seed });
    const scheduled: unknown[][] = [];
    const ctx = { db, auth: { getUserIdentity: async () => null }, scheduler: { runAfter: async (...args: unknown[]) => void scheduled.push(args) } };
    await handlerOf(pruneInternal)(ctx as never, {});
    return { rows: rows("runOutcomes"), scheduled };
  };

  it("deletes outcomes older than seven days and keeps the rest", async () => {
    const now = Date.now();
    const { rows, scheduled } = await prune([
      { outcome: "failed", threadId: "old", at: now - RUN_OUTCOME_RETENTION_MS - MINUTE },
      { outcome: "succeeded", threadId: "old", at: now - RUN_OUTCOME_RETENTION_MS - 2 * MINUTE },
      { outcome: "failed", threadId: "kept", at: now - RUN_OUTCOME_RETENTION_MS + MINUTE },
    ]);
    expect(rows.map(({ threadId }) => threadId)).toEqual(["kept"]);
    expect(scheduled).toEqual([]);
  });

  it("deletes a batch at a time and schedules the next batch", async () => {
    const old = Date.now() - RUN_OUTCOME_RETENTION_MS - MINUTE;
    const { rows, scheduled } = await prune(Array.from({ length: RUN_OUTCOME_PRUNE_BATCH + 1 }, (_, index) =>
      ({ outcome: "failed", threadId: `t${index}`, at: old })));
    expect(rows).toHaveLength(1);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.[0]).toBe(0);
    expect(getFunctionName(scheduled[0]?.[1] as Parameters<typeof getFunctionName>[0])).toBe("runOutcomes:pruneInternal");
  });
});
