import { isThreadBusy } from "@kael/shared/thread-run";
import { v } from "convex/values";
import { Clock, Effect } from "effect";

import { mutation, query } from "./_generated/server";
import { raiseAlert } from "./lib/alerts";
import { findOwnedThread, identityOrganizationId, requireOwnedThread } from "./lib/auth";
import { boundedError, ClientError } from "./lib/errors";
import { currentIdentity, dbRead, dbWrite, runMutationHandler, runQueryHandler } from "./lib/functions";
import {
  MAX_QUEUED_PROMPTS,
  promptQueueWake,
  QUEUE_HANDOFF_MS,
  queuedPromptById,
  queuedPromptContentValidator,
  queuedPromptsOf,
  sendablePrompt,
} from "./lib/promptQueue";

const promptArgs = { threadId: v.string(), promptId: v.string() };

const ownedPrompt = Effect.fnUntraced(function* (args: { threadId: string; promptId: string }) {
  const thread = yield* requireOwnedThread(args.threadId);
  const prompt = yield* queuedPromptById(args.promptId);
  return { thread, prompt: prompt?.threadId === thread.threadId ? prompt : null };
});

const wasSent = (args: { threadId: string; promptId: string }) => Effect.map(
  dbRead((db) => db
    .query("messages")
    .withIndex("by_thread_message_id", (q) => q.eq("threadId", args.threadId).eq("messageId", args.promptId))
    .first()),
  Boolean,
);

export const list = query({
  args: { threadId: v.string() },
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    const identity = yield* currentIdentity;
    const thread = identity && (yield* findOwnedThread(args.threadId, identity.subject));
    if (!thread) return [];
    return (yield* queuedPromptsOf(thread.threadId)).map(({ promptId, text, files, contexts, error }) =>
      ({ promptId, text, files, contexts, error }));
  })),
});

export const wakeTarget = query({
  args: { threadId: v.string() },
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    return yield* promptQueueWake(yield* requireOwnedThread(args.threadId));
  })),
});

export const next = query({
  args: { threadId: v.string() },
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    const thread = yield* requireOwnedThread(args.threadId);
    if (!(yield* promptQueueWake(thread))) return null;
    return yield* sendablePrompt(thread);
  })),
});

export const enqueue = mutation({
  args: { ...promptArgs, ...queuedPromptContentValidator.fields, first: v.optional(v.boolean()) },
  returns: v.boolean(),
  handler: (ctx, { first, ...args }) => runMutationHandler(ctx, Effect.gen(function* () {
    const { thread, prompt } = yield* ownedPrompt(args);
    if (prompt) return true;
    if (yield* wasSent(args)) return true;
    const now = yield* Clock.currentTimeMillis;
    const handingOff = now - thread.updatedAt < QUEUE_HANDOFF_MS && Boolean(yield* sendablePrompt(thread));
    if (!isThreadBusy(thread, now) && !handingOff) return false;
    if (!args.text.trim() && args.files.length === 0 && args.contexts.length === 0) {
      return yield* new ClientError({ code: "EMPTY_PROMPT", message: "Write a message before you queue it." });
    }
    const queue = yield* queuedPromptsOf(thread.threadId);
    if (queue.length >= MAX_QUEUED_PROMPTS) {
      return yield* new ClientError({ code: "PROMPT_QUEUE_FULL", message: `A thread can queue at most ${MAX_QUEUED_PROMPTS} messages.` });
    }
    const organizationId = yield* identityOrganizationId;
    const position = first ? (queue[0]?.position ?? 0) - 1 : (queue.at(-1)?.position ?? 0) + 1;
    yield* dbWrite((db) => db.insert("queuedPrompts", {
      ...args,
      projectId: thread.projectId,
      authorId: thread.authorId,
      ...(organizationId ? { organizationId } : {}),
      position,
      createdAt: now,
    }));
    return true;
  })),
});

export const moveToFront = mutation({
  args: promptArgs,
  returns: v.boolean(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const { thread, prompt } = yield* ownedPrompt(args);
    if (!prompt || !isThreadBusy(thread, yield* Clock.currentTimeMillis)) return false;
    const [front] = yield* queuedPromptsOf(thread.threadId);
    yield* dbWrite((db) => db.patch(prompt._id, {
      error: undefined,
      ...(front && front._id !== prompt._id ? { position: front.position - 1 } : {}),
    }));
    return true;
  })),
});

export const remove = mutation({
  args: promptArgs,
  returns: v.boolean(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const { prompt } = yield* ownedPrompt(args);
    if (!prompt) return false;
    yield* dbWrite((db) => db.delete(prompt._id));
    return true;
  })),
});

export const markFailed = mutation({
  args: { ...promptArgs, error: v.string() },
  returns: v.union(v.literal("marked"), v.literal("sent"), v.literal("gone")),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const { thread, prompt } = yield* ownedPrompt(args);
    if (!prompt) return (yield* wasSent(args)) ? "sent" : "gone";
    const error = boundedError(args.error);
    const waiting = yield* queuedPromptsOf(thread.threadId);
    yield* Effect.forEach(waiting, (row) => dbWrite((db) => db.patch(row._id, { error })), { discard: true });
    yield* raiseAlert(thread, "needs_you");
    return "marked";
  })),
});
