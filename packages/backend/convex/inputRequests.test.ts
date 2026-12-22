import { isThreadSettled } from "@kael/shared/thread-settled";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./lib/rateLimits", () => import("./lib/rateLimits.test-helper"));

import type { Doc } from "./_generated/dataModel";
import { askFromAgentInternal, dismiss } from "./inputRequests";
import { hashAgentPersistenceToken } from "./lib/agentPersistence";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { threadActivity } from "./lib/threadListRow";
import { createTurn } from "./messages";
import { enqueue } from "./promptQueue";
import { listForSidebar, markRunFinished, markRunFinishedFromAgentInternal, stopActiveTurn } from "./threads";

const QUESTIONS = [{ question: "Which database?", options: [{ label: "Postgres", description: "Runs anywhere" }, { label: "SQLite" }] }];
const RUNNING = { status: "running", runId: "run-1", assistantMessageId: "a1" };
const OPEN = { requestId: "r1", assistantMessageId: "a0", questions: QUESTIONS, askedAt: 1 };

async function context(fields: Record<string, unknown> = {}) {
  const tokenHash = await Effect.runPromise(hashAgentPersistenceToken("token"));
  const { db, rows } = fakeDb({
    projects: [{ projectId: "p1", authorId: "owner" }],
    threads: [{ threadId: "t1", projectId: "p1", authorId: "owner", title: "Ship search", updatedAt: 1, run: RUNNING, ...fields }],
    messages: [{ threadId: "t1", projectId: "p1", authorId: "owner", messageId: "a1", role: "assistant", parts: [], agentPersistenceTokenHash: tokenHash }],
    pushDevices: [{ authorId: "owner", token: "ExponentPushToken[phone]", updatedAt: 1 }],
  });
  const alerts: unknown[] = [];
  const ctx = {
    db,
    auth: { getUserIdentity: async () => ({ subject: "owner" }) },
    scheduler: { runAfter: async (_delay: number, _fn: unknown, args: { kind: string }) => void alerts.push(args.kind) },
  };
  const grant = { threadId: "t1", assistantMessageId: "a1", tokenHash };
  return {
    ctx, alerts, grant,
    thread: () => rows("threads")[0] as unknown as Doc<"threads">,
    ask: (args: Record<string, unknown> = {}) => handlerOf(askFromAgentInternal)(ctx, { ...grant, questions: QUESTIONS, ...args }),
    finish: () => handlerOf(markRunFinishedFromAgentInternal)(ctx, { ...grant, runId: "run-1", outcome: "succeeded" }),
    send: (metadata?: unknown) => handlerOf(createTurn)(ctx, {
      projectId: "p1", threadId: "t1", assistantMessageId: "a2",
      userMessage: { messageId: "u2", parts: [{ type: "text", text: "Postgres" }], ...(metadata ? { metadata } : {}) },
    }),
  };
}

describe("asking the user", () => {
  it("stores the questions, and reads as needs you with one alert when the turn ends", async () => {
    const { ctx, ask, finish, alerts, thread } = await context();
    expect(await ask()).toBe(true);
    expect(alerts).toEqual([]);
    expect(threadActivity(thread())).toBe("working");
    await finish();
    expect(thread().inputRequest).toMatchObject({ assistantMessageId: "a1", questions: QUESTIONS });
    expect(threadActivity(thread())).toBe("needs_you");
    expect(alerts).toEqual(["needs_you"]);
    await handlerOf(markRunFinished)(ctx, { threadId: "t1", runId: "run-1" });
    expect(alerts).toEqual(["needs_you"]);
  });

  it("alerts for a question that an automatic turn asked, but not again for later automatic turns", async () => {
    const autopilot = { enabled: true, automaticAssistantMessageId: "a1", handledWakeKeys: [], pullRequestKey: "a/b#1" };
    const asking = await context({ autopilot });
    await asking.ask();
    await asking.finish();
    expect(asking.alerts).toEqual(["needs_you"]);

    const later = await context({ autopilot, inputRequest: OPEN });
    await later.finish();
    expect(later.alerts).toEqual([]);
    expect(later.thread().inputRequest).toEqual(OPEN);
  });

  it("stays quiet when the user has already queued the next message", async () => {
    const { ctx, ask, finish, alerts } = await context();
    await ask();
    await handlerOf(enqueue)(ctx, { threadId: "t1", promptId: "q1", text: "Use Postgres", files: [], contexts: [] });
    await finish();
    expect(alerts).toEqual([]);
  });

  it("drops the question of a run the user stopped", async () => {
    const { ctx, ask, finish, alerts, thread } = await context();
    await ask();
    await handlerOf(stopActiveTurn)(ctx, { threadId: "t1", runId: "run-1" });
    expect(await ask()).toBe(false);
    await finish();
    expect(thread().inputRequest).toBeUndefined();
    expect(alerts).toEqual([]);
  });

  it.each([
    ["a subagent", { subagent: { parentThreadId: "main", path: "1", prompt: "x", startedAt: 1 } }],
    ["a crew thread", { pilotThreadId: "pilot" }],
  ])("refuses %s, which asks its own coordinator", async (_name, fields) => {
    const { ask, thread } = await context(fields);
    await expect(ask()).rejects.toThrow(/INPUT_REQUEST_NOT_ALLOWED/);
    expect(thread().inputRequest).toBeUndefined();
  });

  it("refuses another turn's grant and malformed questions", async () => {
    const { ask } = await context();
    await expect(ask({ tokenHash: "forged" })).rejects.toThrow(/AGENT_PERSISTENCE_GRANT_INVALID/);
    await expect(ask({ questions: [] })).rejects.toThrow(/INVALID_INPUT_REQUEST/);
    await expect(ask({ questions: [{ question: "Go?", options: [{ label: "Yes" }] }] })).rejects.toThrow(/INVALID_INPUT_REQUEST/);
  });
});

describe("an open question", () => {
  it("closes on the user's next message, not on one another agent sends", async () => {
    const user = await context({ run: undefined, inputRequest: OPEN });
    await user.send();
    expect(user.thread().inputRequest).toBeUndefined();

    const report = await context({ run: undefined, inputRequest: OPEN });
    await report.send({ subagent: { kind: "report", reports: [] } });
    expect(report.thread().inputRequest).toEqual(OPEN);
  });

  it("is dismissed only by the thread's owner, and only while it is still the open one", async () => {
    const { ctx, thread } = await context({ run: undefined, inputRequest: OPEN });
    const other = { ...ctx, auth: { getUserIdentity: async () => ({ subject: "other" }) } };
    await expect(handlerOf(dismiss)(other, { threadId: "t1", requestId: "r1" })).rejects.toThrow();
    await handlerOf(dismiss)(ctx, { threadId: "t1", requestId: "older" });
    expect(thread().inputRequest).toEqual(OPEN);
    await handlerOf(dismiss)(ctx, { threadId: "t1", requestId: "r1" });
    expect(thread().inputRequest).toBeUndefined();
  });

  it("keeps an old thread in the active list until the user settles it", async () => {
    const { ctx, thread } = await context({ run: undefined, inputRequest: OPEN });
    const now = Date.now();
    expect(await handlerOf(listForSidebar)(ctx, { settledBefore: now })).toMatchObject([{ threadId: "t1", activity: "needs_you" }]);
    expect(isThreadSettled(thread(), now)).toBe(false);
    expect(isThreadSettled({ ...thread(), settledOverride: "settled" }, now)).toBe(true);
    expect(isThreadSettled({ ...thread(), inputRequest: undefined }, now)).toBe(true);
  });
});
