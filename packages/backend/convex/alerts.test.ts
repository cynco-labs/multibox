import { Effect } from "effect";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./lib/rateLimits", () => import("./lib/rateLimits.test-helper"));

import { hashAgentPersistenceToken } from "./lib/agentPersistence";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { enqueue } from "./promptQueue";
import { forgetInternal, register, unregister } from "./pushDevices";
import { markRunFinished, markRunFinishedFromAgentInternal, recordAgentRunIssue, recordAgentRunIssueFromAgentInternal, stopActiveTurn } from "./threads";

const PHONE = "ExponentPushToken[phone]";

async function context(fields: Record<string, unknown> = {}) {
  const tokenHash = await Effect.runPromise(hashAgentPersistenceToken("token"));
  const { db, rows } = fakeDb({
    projects: [{ projectId: "p1", authorId: "owner" }],
    threads: [{
      threadId: "t1", projectId: "p1", authorId: "owner", title: "Ship search",
      run: { status: "running", runId: "run-1", assistantMessageId: "a1" }, ...fields,
    }],
    messages: [{ threadId: "t1", projectId: "p1", authorId: "owner", messageId: "a1", role: "assistant", parts: [], agentPersistenceTokenHash: tokenHash }],
    pushDevices: [{ authorId: "owner", token: PHONE, updatedAt: 1 }],
  });
  const scheduled: unknown[] = [];
  const ctx = {
    db,
    auth: { getUserIdentity: async () => ({ subject: "owner" }) },
    scheduler: { runAfter: async (_delay: number, _fn: unknown, args: unknown) => void scheduled.push(args) },
  };
  const grant = { threadId: "t1", assistantMessageId: "a1", tokenHash };
  return {
    ctx, rows, scheduled, thread: () => rows("threads")[0]!,
    succeed: () => handlerOf(markRunFinishedFromAgentInternal)(ctx, { ...grant, runId: "run-1", outcome: "succeeded" }),
    fail: () => handlerOf(recordAgentRunIssueFromAgentInternal)(ctx, { ...grant, issue: { runId: "run-1", message: "Boom", occurredAt: 1 } }),
  };
}

describe("thread alerts", () => {
  it("tells the owner's phone that a run finished", async () => {
    const { succeed, scheduled, thread } = await context();
    await succeed();
    expect(thread()).toMatchObject({ alert: { kind: "finished" }, unreadAt: expect.any(Number) });
    expect(scheduled).toEqual([{ tokens: [PHONE], kind: "finished", title: "Ship search", projectId: "p1", threadId: "t1" }]);
  });

  it("reports a failed run once, even when the run is closed again afterwards", async () => {
    const { ctx, fail, scheduled, thread } = await context();
    await fail();
    await handlerOf(recordAgentRunIssue)(ctx, { threadId: "t1", issue: { runId: "run-1", message: "Boom", occurredAt: 2 } });
    await handlerOf(markRunFinished)(ctx, { threadId: "t1", runId: "run-1" });
    expect(scheduled).toMatchObject([{ kind: "failed" }]);
    expect(thread()).toMatchObject({ alert: { kind: "failed" } });
  });

  it("stays quiet between queued prompts, and for a run the user stopped", async () => {
    const queued = await context();
    await handlerOf(enqueue)(queued.ctx, { threadId: "t1", promptId: "q1", text: "Next", files: [], contexts: [] });
    expect(await queued.succeed()).toMatchObject({ queue: { threadId: "t1", authorId: "owner" } });
    expect(queued.scheduled).toEqual([]);
    expect(queued.thread().unreadAt).toBeUndefined();

    const stopped = await context();
    await handlerOf(stopActiveTurn)(stopped.ctx, { threadId: "t1", runId: "run-1" });
    await stopped.succeed();
    expect(stopped.scheduled).toEqual([]);
  });

  it.each([
    ["a crew thread, which reports to its Pilot", { pilotThreadId: "pilot" }],
    ["a side thread", { parentThreadId: "main" }],
    ["a subagent", { subagent: { parentThreadId: "main", path: "1", prompt: "x", startedAt: 1, placement: "shared" } }],
    ["a turn autopilot started", { autopilot: { enabled: true, automaticAssistantMessageId: "a1", handledWakeKeys: [], pullRequestKey: "a/b#1" } }],
  ])("stays quiet for %s", async (_name, fields) => {
    const { succeed, scheduled } = await context(fields);
    await succeed();
    expect(scheduled).toEqual([]);
  });
});

describe("push devices", () => {
  it("moves a phone to whoever signed in on it last, and forgets it on request", async () => {
    const { ctx, rows } = await context();
    const other = { ...ctx, auth: { getUserIdentity: async () => ({ subject: "other" }) } };
    await handlerOf(register)(other, { token: PHONE });
    expect(rows("pushDevices")).toMatchObject([{ authorId: "other", token: PHONE }]);
    await handlerOf(unregister)(ctx, { token: PHONE });
    expect(rows("pushDevices")).toHaveLength(1);
    await handlerOf(unregister)(other, { token: PHONE });
    expect(rows("pushDevices")).toEqual([]);
    await handlerOf(register)(ctx, { token: PHONE });
    await handlerOf(forgetInternal)(ctx, { tokens: [PHONE] });
    expect(rows("pushDevices")).toEqual([]);
    await expect(handlerOf(register)(ctx, { token: "nonsense" })).rejects.toThrow(/INVALID_PUSH_TOKEN/);
  });
});
