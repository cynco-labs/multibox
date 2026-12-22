import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./lib/rateLimits", () => import("./lib/rateLimits.test-helper"));

import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { createTurn } from "./messages";
import { enqueue, list, markFailed, moveToFront, next, remove, wakeTarget } from "./promptQueue";
import { markRunFinished, markRunStarted, recordAgentRunIssue, removeInternal, stopActiveTurn } from "./threads";

const running = { status: "running", runId: "run-1", assistantMessageId: "assistant-1", startedAt: 1 };

function context(fields: Record<string, unknown> = {}, seed: Record<string, Array<Record<string, unknown>>> = {}) {
  const { db, rows } = fakeDb({
    projects: [{ projectId: "p1", authorId: "owner" }],
    threads: [{ threadId: "t1", projectId: "p1", authorId: "owner", title: "Ship search", run: running, ...fields }],
    ...seed,
  });
  const scheduled: unknown[] = [];
  const ctx = {
    db,
    auth: { getUserIdentity: async () => ({ subject: "owner", org_id: "org-1" }) },
    scheduler: { runAfter: async (_delay: number, _fn: unknown, args: unknown) => void scheduled.push(args) },
  };
  return { ctx, rows, scheduled, thread: () => rows("threads")[0]! };
}

const prompt = (promptId: string, extra: { first?: boolean } = {}) =>
  ({ threadId: "t1", promptId, text: `Do ${promptId}`, files: [], contexts: [], ...extra });

const queuedIds = async (ctx: unknown) =>
  (await handlerOf(list)(ctx, { threadId: "t1" }) as Array<{ promptId: string }>).map((row) => row.promptId);

const turn = (ctx: unknown, messageId: string, extra: { fromQueue?: boolean } = {}) => handlerOf(createTurn)(ctx, {
  projectId: "p1", threadId: "t1", assistantMessageId: `reply-${messageId}`,
  userMessage: { messageId, parts: [{ type: "text", text: `Do ${messageId}` }] }, ...extra,
});

const finish = (ctx: unknown, runId = "run-1") => handlerOf(markRunFinished)(ctx, { threadId: "t1", runId });

describe("prompt queue", () => {
  it("keeps prompts in order while a run is active, and offers the first one once it ends", async () => {
    const { ctx } = context();
    for (const id of ["a", "b"]) expect(await handlerOf(enqueue)(ctx, prompt(id))).toBe(true);
    expect(await handlerOf(enqueue)(ctx, prompt("a"))).toBe(true);
    await handlerOf(enqueue)(ctx, prompt("urgent", { first: true }));
    expect(await queuedIds(ctx)).toEqual(["urgent", "a", "b"]);
    expect(await handlerOf(wakeTarget)(ctx, { threadId: "t1" })).toBeNull();

    await finish(ctx);
    expect(await handlerOf(wakeTarget)(ctx, { threadId: "t1" })).toEqual({ threadId: "t1", authorId: "owner", organizationId: "org-1" });
    expect(await handlerOf(next)(ctx, { threadId: "t1" })).toMatchObject({ promptId: "urgent" });
  });

  it("refuses a prompt on an idle thread, so the client sends it directly", async () => {
    const { ctx, rows } = context({ run: undefined });
    expect(await handlerOf(enqueue)(ctx, prompt("a"))).toBe(false);
    expect(rows("queuedPrompts")).toEqual([]);
  });

  it("queues behind a prompt that is about to be sent, but not behind one nobody picked up", async () => {
    const { ctx, thread } = context();
    await handlerOf(enqueue)(ctx, prompt("a"));
    await finish(ctx);
    expect(await handlerOf(enqueue)(ctx, prompt("b"))).toBe(true);
    await ctx.db.patch(thread()._id as never, { updatedAt: Date.now() - 120_000 } as never);
    expect(await handlerOf(enqueue)(ctx, prompt("c"))).toBe(false);
  });

  it("sends each queued prompt exactly once", async () => {
    const { ctx } = context();
    for (const id of ["a", "b"]) await handlerOf(enqueue)(ctx, prompt(id));
    await finish(ctx);
    expect(await turn(ctx, "a", { fromQueue: true })).toBe("reply-a");
    expect(await queuedIds(ctx)).toEqual(["b"]);
    await expect(turn(ctx, "a", { fromQueue: true })).rejects.toThrow(/QUEUED_PROMPT_GONE/);
    expect(await handlerOf(enqueue)(ctx, prompt("a"))).toBe(true);
    expect(await queuedIds(ctx)).toEqual(["b"]);
  });

  it("does not send a prompt that was discarded before its turn", async () => {
    const { ctx, rows } = context();
    await handlerOf(enqueue)(ctx, prompt("a"));
    expect(await handlerOf(remove)(ctx, { threadId: "t1", promptId: "a" })).toBe(true);
    await finish(ctx);
    expect(await handlerOf(next)(ctx, { threadId: "t1" })).toBeNull();
    await expect(turn(ctx, "a", { fromQueue: true })).rejects.toThrow(/QUEUED_PROMPT_GONE/);
    expect(rows("messages")).toEqual([]);
  });

  it("holds the queue after a failed run until a later run succeeds", async () => {
    const { ctx } = context();
    await handlerOf(enqueue)(ctx, prompt("a"));
    await handlerOf(recordAgentRunIssue)(ctx, { threadId: "t1", issue: { runId: "run-1", message: "Out of credits", occurredAt: 1 } });
    expect(await handlerOf(next)(ctx, { threadId: "t1" })).toBeNull();
    expect(await handlerOf(enqueue)(ctx, prompt("retry"))).toBe(false);

    await turn(ctx, "retry");
    await handlerOf(markRunStarted)(ctx, { threadId: "t1", runId: "run-2", assistantMessageId: "reply-retry" });
    await finish(ctx, "run-2");
    expect(await handlerOf(next)(ctx, { threadId: "t1" })).toMatchObject({ promptId: "a" });
  });

  it("goes on to the next prompt when the user stops a run", async () => {
    const { ctx } = context();
    for (const id of ["a", "b"]) await handlerOf(enqueue)(ctx, prompt(id));
    await handlerOf(moveToFront)(ctx, { threadId: "t1", promptId: "b" });
    await handlerOf(stopActiveTurn)(ctx, { threadId: "t1", runId: "run-1" });
    await finish(ctx);
    expect(await handlerOf(next)(ctx, { threadId: "t1" })).toMatchObject({ promptId: "b" });
  });

  it("pauses on a prompt that could not be sent and asks for the user", async () => {
    const { ctx, thread } = context();
    for (const id of ["a", "b"]) await handlerOf(enqueue)(ctx, prompt(id));
    await finish(ctx);
    expect(await handlerOf(markFailed)(ctx, { threadId: "t1", promptId: "a", error: "Connect a model" })).toBe("marked");
    expect(await handlerOf(next)(ctx, { threadId: "t1" })).toBeNull();
    expect(await handlerOf(list)(ctx, { threadId: "t1" })).toMatchObject([
      { promptId: "a", error: "Connect a model" },
      { promptId: "b", error: "Connect a model" },
    ]);
    expect(thread()).toMatchObject({ alert: { kind: "needs_you" } });
    expect(await handlerOf(moveToFront)(ctx, { threadId: "t1", promptId: "a" })).toBe(false);
    expect(await handlerOf(next)(ctx, { threadId: "t1" })).toBeNull();
  });

  it("tells a prompt that was sent from one that was taken back", async () => {
    const { ctx, thread } = context({}, { messages: [{ threadId: "t1", messageId: "sent", projectId: "p1", authorId: "owner" }] });
    const failed = (promptId: string) => handlerOf(markFailed)(ctx, { threadId: "t1", promptId, error: "No machine" });
    expect(await failed("sent")).toBe("sent");
    expect(await failed("taken-back")).toBe("gone");
    expect(thread().alert).toBeUndefined();
  });

  it("limits how many prompts wait and rejects an empty one", async () => {
    const { ctx } = context();
    await expect(handlerOf(enqueue)(ctx, { ...prompt("empty"), text: " " })).rejects.toThrow(/EMPTY_PROMPT/);
    for (let index = 0; index < 20; index += 1) await handlerOf(enqueue)(ctx, prompt(`p${index}`));
    await expect(handlerOf(enqueue)(ctx, prompt("one-more"))).rejects.toThrow(/PROMPT_QUEUE_FULL/);
  });

  it("belongs to the thread's owner and goes away with the thread", async () => {
    const { ctx, rows } = context();
    await handlerOf(enqueue)(ctx, prompt("a"));
    const stranger = { ...ctx, auth: { getUserIdentity: async () => ({ subject: "stranger" }) } };
    expect(await handlerOf(list)(stranger, { threadId: "t1" })).toEqual([]);
    await expect(handlerOf(remove)(stranger, { threadId: "t1", promptId: "a" })).rejects.toThrow(/UNAUTHORIZED/);
    await finish(ctx);
    await handlerOf(removeInternal)(ctx, { authorId: "owner", threadId: "t1" } as never);
    expect(rows("queuedPrompts")).toEqual([]);
  });
});
