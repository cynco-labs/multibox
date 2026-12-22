import { activeRun } from "@kael/shared/thread-run";
import { MAX_OPEN_WAITS, MAX_PROCESS_WAIT_MS, MAX_TIMER_WAIT_MS, MAX_WAIT_TURNS, MIN_WAIT_MS, waitWakeOf } from "@kael/shared/thread-wait";
import { v } from "convex/values";
import { Clock, Effect } from "effect";

import { internal } from "./_generated/api";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { runMutation } from "./lib/action";
import { hashAgentPersistenceToken, requireAgentPersistenceGrant } from "./lib/agentPersistence";
import { machineThread } from "./lib/agentRun";
import { findOwnedThread, requireOwnedThread } from "./lib/auth";
import { ClientError } from "./lib/errors";
import { currentUserId, dbRead, dbWrite, runMutationHandler, runQueryHandler } from "./lib/functions";
import { runDefaultAction } from "./lib/runtime";
import { requireServer } from "./lib/serverIdentity";
import { dueWaits, threadWaitValidator, withoutWaits, withWaits } from "./lib/threadWait";

const MAX_SWEPT_THREADS = 500;

const openArgs = {
  threadId: v.string(),
  assistantMessageId: v.string(),
  note: v.string(),
  delayMs: v.number(),
  processName: v.optional(v.string()),
  organizationId: v.optional(v.string()),
};

const openedValidator = v.object({ waitId: v.string(), dueAt: v.number() });

export const openFromAgentInternal = internalMutation({
  args: { ...openArgs, tokenHash: v.string() },
  returns: openedValidator,
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const { thread } = yield* requireAgentPersistenceGrant(args);
    const run = activeRun(thread);
    if (run?.assistantMessageId !== args.assistantMessageId || run.stopped) {
      return yield* new ClientError({ code: "WAIT_TURN_ENDED", message: "The turn has ended, so nothing is waiting." });
    }
    if (thread.subagent || thread.pilotThreadId) {
      return yield* new ClientError({ code: "WAIT_NOT_ALLOWED", message: "A thread that reports to another agent cannot wait. End your turn and say what remains." });
    }
    const longest = args.processName === undefined ? MAX_TIMER_WAIT_MS : MAX_PROCESS_WAIT_MS;
    if (!args.note.trim() || !(args.delayMs >= MIN_WAIT_MS && args.delayMs <= longest)) {
      return yield* new ClientError({ code: "INVALID_WAIT", message: "Say what you are waiting for, and wait between a minute and the longest time allowed." });
    }
    const open = thread.waiting?.waits ?? [];
    if (open.length >= MAX_OPEN_WAITS) {
      return yield* new ClientError({ code: "TOO_MANY_WAITS", message: `This thread already has ${MAX_OPEN_WAITS} open waits. Cancel one first with cancel_waits.` });
    }
    if ((thread.waitTurns ?? 0) + open.length >= MAX_WAIT_TURNS) {
      return yield* new ClientError({
        code: "WAIT_LIMIT_REACHED",
        message: `This thread has resumed itself ${MAX_WAIT_TURNS} times without a message from the user. End your turn, say where things stand, and let the user decide whether to go on.`,
      });
    }
    const { sandboxId } = yield* machineThread(thread);
    if (args.processName !== undefined && !sandboxId) {
      return yield* new ClientError({ code: "WAIT_WITHOUT_MACHINE", message: "This thread has no machine to wait on." });
    }
    const startedAt = yield* Clock.currentTimeMillis;
    const wait = {
      waitId: crypto.randomUUID(),
      note: args.note,
      startedAt,
      dueAt: startedAt + args.delayMs,
      ...(args.processName !== undefined && sandboxId ? { process: { name: args.processName, sandboxId } } : {}),
    };
    yield* dbWrite((db) => db.patch(thread._id, { waiting: withWaits(thread.waiting ?? { organizationId: args.organizationId }, [...open, wait]) }));
    return { waitId: wait.waitId, dueAt: wait.dueAt };
  })),
});

export const openFromAgent = action({
  args: { ...openArgs, persistenceToken: v.string() },
  returns: openedValidator,
  handler: (ctx, { persistenceToken, ...args }): Promise<{ waitId: string; dueAt: number }> => runDefaultAction(ctx, Effect.gen(function* () {
    return yield* runMutation(internal.waits.openFromAgentInternal, {
      ...args,
      tokenHash: yield* hashAgentPersistenceToken(persistenceToken),
    });
  })),
});

const grantArgs = { threadId: v.string(), assistantMessageId: v.string() };

export const cancelFromAgentInternal = internalMutation({
  args: { ...grantArgs, tokenHash: v.string() },
  returns: v.number(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const { thread } = yield* requireAgentPersistenceGrant(args);
    const open = thread.waiting?.waits.length ?? 0;
    if (open > 0) yield* dbWrite((db) => db.patch(thread._id, { waiting: undefined }));
    return open;
  })),
});

export const cancelFromAgent = action({
  args: { ...grantArgs, persistenceToken: v.string() },
  returns: v.number(),
  handler: (ctx, { persistenceToken, ...args }): Promise<number> => runDefaultAction(ctx, Effect.gen(function* () {
    return yield* runMutation(internal.waits.cancelFromAgentInternal, {
      ...args,
      tokenHash: yield* hashAgentPersistenceToken(persistenceToken),
    });
  })),
});

export const cancel = mutation({
  args: { threadId: v.string(), waitIds: v.array(v.string()) },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const thread = yield* requireOwnedThread(args.threadId);
    if (thread.waiting) {
      yield* dbWrite((db) => db.patch(thread._id, { waiting: withoutWaits(thread.waiting, args.waitIds) }));
    }
    return null;
  })),
});

export const state = query({
  args: { threadId: v.string() },
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    const thread = yield* findOwnedThread(args.threadId, yield* currentUserId);
    if (!thread?.waiting) return null;
    return { projectId: thread.projectId, waits: thread.waiting.waits, due: dueWaits(thread, yield* Clock.currentTimeMillis) };
  })),
});

export const restore = mutation({
  args: { threadId: v.string(), messageId: v.string(), waits: v.array(threadWaitValidator), organizationId: v.optional(v.string()) },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const thread = yield* requireOwnedThread(args.threadId);
    const message = yield* dbRead((db) => db
      .query("messages")
      .withIndex("by_message_id", (q) => q.eq("messageId", args.messageId))
      .unique());
    const taken = message?.threadId === thread.threadId ? waitWakeOf(message.metadata) ?? [] : [];
    const open = thread.waiting?.waits ?? [];
    const returned = args.waits.filter(({ waitId }) => taken.includes(waitId) && !open.some((wait) => wait.waitId === waitId));
    if (returned.length === 0) return null;
    yield* dbWrite((db) => db.patch(thread._id, {
      waiting: withWaits(thread.waiting ?? { organizationId: args.organizationId }, [...open, ...returned]),
      waitTurns: Math.max(0, (thread.waitTurns ?? 0) - 1),
    }));
    return null;
  })),
});

export const processEnded = mutation({
  args: { threadId: v.string(), waitId: v.string(), exitCode: v.optional(v.number()) },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const thread = yield* requireOwnedThread(args.threadId);
    const wait = thread.waiting?.waits.find(({ waitId }) => waitId === args.waitId);
    if (!thread.waiting || !wait?.process || wait.process.ended) return null;
    const at = yield* Clock.currentTimeMillis;
    const ended = { ...wait, process: { ...wait.process, ended: { at, ...(args.exitCode === undefined ? {} : { exitCode: args.exitCode }) } } };
    yield* dbWrite((db) => db.patch(thread._id, {
      waiting: withWaits(thread.waiting, thread.waiting?.waits.map((open) => open === wait ? ended : open) ?? []),
    }));
    return null;
  })),
});

export const sweep = query({
  args: {},
  handler: (ctx) => runQueryHandler(ctx, Effect.gen(function* () {
    yield* requireServer;
    const now = yield* Clock.currentTimeMillis;
    const threads = yield* dbRead((db) => db
      .query("threads")
      .withIndex("by_wake_at", (q) => q.gte("waiting.wakeAt", 0))
      .take(MAX_SWEPT_THREADS));
    return threads.map((thread) => {
      const due = dueWaits(thread, now);
      return {
        threadId: thread.threadId,
        authorId: thread.authorId,
        ...(thread.waiting?.organizationId ? { organizationId: thread.waiting.organizationId } : {}),
        due: due.length > 0,
        watch: thread.waiting?.waits.filter((wait) => wait.process && !due.includes(wait)).map(({ waitId }) => waitId) ?? [],
      };
    });
  })),
});
