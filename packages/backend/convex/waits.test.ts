import { MAX_OPEN_WAITS, MAX_PROCESS_WAIT_MS, MAX_TIMER_WAIT_MS, MAX_WAIT_TURNS, waitWakeMetadata } from "@kael/shared/thread-wait";
import { isThreadSettled } from "@kael/shared/thread-settled";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./lib/rateLimits", () => import("./lib/rateLimits.test-helper"));

import { hashAgentPersistenceToken } from "./lib/agentPersistence";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";
import { createTurn } from "./messages";
import { claimIdleThreadMachineDeletionInternal, listForSidebar, markRunFinishedFromAgentInternal, setSettlement, stopActiveTurn } from "./threads";
import { cancel, cancelFromAgentInternal, openFromAgentInternal, processEnded, restore, state, sweep } from "./waits";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const RUNNING = { status: "running", runId: "run-1", assistantMessageId: "a1" };
const timer = (waitId: string, dueAt = NOW + 10 * MINUTE) => ({ waitId, note: `note ${waitId}`, startedAt: NOW, dueAt });
const waitingFor = (...waits: Array<ReturnType<typeof timer>>) => ({ waits, wakeAt: Math.min(...waits.map(({ dueAt }) => dueAt)) });

async function context(fields: Record<string, unknown> = {}) {
  const tokenHash = await Effect.runPromise(hashAgentPersistenceToken("token"));
  const { db, rows } = fakeDb({
    projects: [{ projectId: "p1", authorId: "owner" }],
    threads: [{ threadId: "t1", projectId: "p1", authorId: "owner", title: "Ship search", updatedAt: 1, sandboxId: "box-1", run: RUNNING, ...fields }],
    messages: [{ threadId: "t1", projectId: "p1", authorId: "owner", messageId: "a1", role: "assistant", parts: [], agentPersistenceTokenHash: tokenHash }],
    pushDevices: [{ authorId: "owner", token: "ExponentPushToken[phone]", updatedAt: 1 }],
  });
  const alerts: unknown[] = [];
  const as = (identity: Record<string, string>) => ({
    db,
    auth: { getUserIdentity: async () => identity },
    scheduler: { runAfter: async (_delay: number, _fn: unknown, args: { kind: string }) => void alerts.push(args.kind) },
  });
  const ctx = as({ subject: "owner" });
  const grant = { threadId: "t1", assistantMessageId: "a1", tokenHash };
  return {
    ctx, as, alerts,
    thread: () => rows("threads")[0]!,
    open: (args: Record<string, unknown> = {}) => handlerOf(openFromAgentInternal)(ctx, { ...grant, note: "Check the deploy", delayMs: 10 * MINUTE, ...args }),
    cancelOwn: () => handlerOf(cancelFromAgentInternal)(ctx, grant),
    finish: () => handlerOf(markRunFinishedFromAgentInternal)(ctx, { ...grant, runId: "run-1", outcome: "succeeded" }),
    send: (metadata?: unknown, messageId = "u2") => handlerOf(createTurn)(ctx, {
      projectId: "p1", threadId: "t1", assistantMessageId: `reply-${messageId}`,
      userMessage: { messageId, parts: [{ type: "text", text: "Go on" }], ...(metadata ? { metadata } : {}) },
    }),
  };
}

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

describe("setting a wait", () => {
  it("shows the thread as waiting when the turn ends, with no finished alert", async () => {
    const { ctx, open, finish, alerts, thread } = await context();
    await open({ organizationId: "org-1" });
    await open({ processName: "tests", delayMs: 60 * MINUTE });
    expect(await finish()).toMatchObject({ waitDue: false });
    expect(thread().waiting).toMatchObject({
      organizationId: "org-1",
      wakeAt: NOW + 10 * MINUTE,
      waits: [{ note: "Check the deploy" }, { process: { name: "tests", sandboxId: "box-1" }, dueAt: NOW + 60 * MINUTE }],
    });
    expect(alerts).toEqual([]);
    expect(await handlerOf(listForSidebar)(ctx, { settledBefore: NOW })).toMatchObject([{ threadId: "t1", activity: "waiting" }]);
    expect(isThreadSettled({ updatedAt: 1, waiting: {} }, NOW)).toBe(false);
    expect(await handlerOf(claimIdleThreadMachineDeletionInternal)(ctx, { threadId: "t1", sandboxId: "box-1", idleSince: NOW, attemptId: "x" })).toBe(false);
  });

  it("still alerts when a turn ends with nothing left to wait for", async () => {
    const { open, cancelOwn, finish, alerts } = await context();
    await open();
    expect(await cancelOwn()).toBe(1);
    await finish();
    expect(alerts).toEqual(["finished"]);
  });

  it("asks for a wake when a wait came due during the turn", async () => {
    const { open, finish } = await context();
    await open({ delayMs: MINUTE });
    vi.setSystemTime(NOW + 2 * MINUTE);
    expect(await finish()).toMatchObject({ waitDue: true });
  });

  it("refuses waits outside the limits", async () => {
    const { open } = await context();
    await expect(open({ delayMs: MAX_TIMER_WAIT_MS + 1 })).rejects.toThrow(/INVALID_WAIT/);
    await expect(open({ processName: "tests", delayMs: MAX_PROCESS_WAIT_MS + 1 })).rejects.toThrow(/INVALID_WAIT/);
    await expect(open({ delayMs: Number.NaN })).rejects.toThrow(/INVALID_WAIT/);
    await expect(open({ tokenHash: "forged" })).rejects.toThrow(/AGENT_PERSISTENCE_GRANT_INVALID/);
    for (let count = 0; count < MAX_OPEN_WAITS; count += 1) await open();
    await expect(open()).rejects.toThrow(/TOO_MANY_WAITS/);
  });

  it("counts open waits towards the turns a thread may start by itself", async () => {
    const { open } = await context({ waitTurns: MAX_WAIT_TURNS - 1 });
    await open();
    await expect(open()).rejects.toThrow(/WAIT_LIMIT_REACHED/);
  });

  it.each([
    ["a subagent", { subagent: { parentThreadId: "main", path: "1", prompt: "x", startedAt: 1 } }, /WAIT_NOT_ALLOWED/],
    ["a crew thread", { pilotThreadId: "pilot" }, /WAIT_NOT_ALLOWED/],
    ["a stopped turn", { run: { ...RUNNING, stopped: true } }, /WAIT_TURN_ENDED/],
  ])("refuses %s", async (_name, fields, error) => {
    const { open } = await context(fields);
    await expect(open()).rejects.toThrow(error);
  });
});

describe("a wake", () => {
  it("takes the due waits once, keeps the others, and counts the turn", async () => {
    const { send, thread } = await context({ run: undefined, waiting: waitingFor(timer("w1", NOW), timer("w2")), waitTurns: 3 });
    await send(waitWakeMetadata([{ waitId: "w1" }]));
    expect(thread()).toMatchObject({ waitTurns: 4, waiting: { waits: [{ waitId: "w2" }], wakeAt: NOW + 10 * MINUTE }, run: { status: "queued" } });
    await expect(send(waitWakeMetadata([{ waitId: "w1" }]), "u3")).rejects.toThrow(/AGENT_RUN_ACTIVE/);
  });

  it("is refused before a wait is due, and after it was canceled", async () => {
    const { ctx, send } = await context({ run: undefined, waiting: waitingFor(timer("w1")) });
    await expect(send(waitWakeMetadata([{ waitId: "w1" }]))).rejects.toThrow(/WAIT_WAKE_STALE/);
    vi.setSystemTime(NOW + 20 * MINUTE);
    await handlerOf(cancel)(ctx, { threadId: "t1", waitIds: ["w1"] });
    await expect(send(waitWakeMetadata([{ waitId: "w1" }]))).rejects.toThrow(/WAIT_WAKE_STALE/);
  });

  it("gives back only the waits its own message took", async () => {
    const { ctx, send, thread } = await context({ run: undefined, waiting: waitingFor(timer("w1", NOW)) });
    await send(waitWakeMetadata([{ waitId: "w1" }]));
    await handlerOf(restore)(ctx, { threadId: "t1", messageId: "unknown", waits: [timer("w1", NOW)] });
    expect(thread().waiting).toBeUndefined();
    await handlerOf(restore)(ctx, { threadId: "t1", messageId: "u2", waits: [timer("w1", NOW), timer("w9", NOW)] });
    expect(thread()).toMatchObject({ waitTurns: 0, waiting: { waits: [{ waitId: "w1" }] } });
  });

  it("starts the count again when the user writes, and leaves the waits open", async () => {
    const { send, thread } = await context({ run: undefined, waiting: waitingFor(timer("w1")), waitTurns: 7 });
    await send();
    expect(thread()).toMatchObject({ waitTurns: 0, waiting: { waits: [{ waitId: "w1" }] } });
  });
});

describe("a process wait", () => {
  const build = { ...timer("w1"), process: { name: "build", sandboxId: "box-1" } };

  it("is due as soon as the process ends, and keeps the first result", async () => {
    const { ctx, thread } = await context({ run: undefined, waiting: waitingFor(build) });
    expect(await handlerOf(state)(ctx, { threadId: "t1" })).toMatchObject({ due: [] });
    await handlerOf(processEnded)(ctx, { threadId: "t1", waitId: "w1", exitCode: 1 });
    await handlerOf(processEnded)(ctx, { threadId: "t1", waitId: "w1", exitCode: 0 });
    expect(await handlerOf(state)(ctx, { threadId: "t1" })).toMatchObject({ due: [{ process: { ended: { exitCode: 1 } } }] });
    expect(thread().waiting).toMatchObject({ wakeAt: NOW });
  });
});

describe("canceling", () => {
  it.each([
    ["stopping the run", { run: RUNNING }, stopActiveTurn, { runId: "run-1" }],
    ["settling the thread", { run: undefined }, setSettlement, { settled: true }],
    ["stopping the wait", { run: undefined }, cancel, { waitIds: ["w1"] }],
  ])("happens on %s", async (_name, fields, action, args) => {
    const { ctx, thread } = await context({ ...fields, waiting: waitingFor(timer("w1")) });
    await handlerOf(action)(ctx, { threadId: "t1", ...args });
    expect(thread().waiting).toBeUndefined();
  });

  it("is refused to anyone but the thread's owner", async () => {
    const { as, thread } = await context({ run: undefined, waiting: waitingFor(timer("w1")) });
    const other = as({ subject: "other" });
    await expect(handlerOf(cancel)(other, { threadId: "t1", waitIds: ["w1"] })).rejects.toThrow();
    await expect(handlerOf(processEnded)(other, { threadId: "t1", waitId: "w1" })).rejects.toThrow();
    await expect(handlerOf(restore)(other, { threadId: "t1", messageId: "u2", waits: [] })).rejects.toThrow();
    expect(await handlerOf(state)(other, { threadId: "t1" })).toBeNull();
    expect(thread().waiting).toBeDefined();
  });
});

describe("the sweep", () => {
  it("lists what is due and what needs watching, for the server only", async () => {
    const build = { ...timer("w2"), process: { name: "build", sandboxId: "box-1" } };
    const { ctx, as } = await context({ run: undefined, waiting: { ...waitingFor(timer("w1", NOW), build), organizationId: "org-1" } });
    await expect(handlerOf(sweep)(ctx, {})).rejects.toThrow(/UNAUTHORIZED/);
    const server = as({ issuer: MULTIBOX_SERVER_ISSUER, subject: MULTIBOX_SERVER_SUBJECT });
    expect(await handlerOf(sweep)(server, {})).toEqual([{ threadId: "t1", authorId: "owner", organizationId: "org-1", due: true, watch: ["w2"] }]);
  });
});
