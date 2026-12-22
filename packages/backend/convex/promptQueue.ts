import { appendDiffPromptContexts } from "@kael/shared/queued-prompt";
import { isThreadBusy } from "@kael/shared/thread-run";
import type { UIMessage } from "ai";
import { v } from "convex/values";
import { Clock, Effect } from "effect";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { action, internalQuery, mutation, query } from "./_generated/server";
import { runQuery } from "./lib/action";
import { hashAgentPersistenceToken, requireAgentPersistenceGrant } from "./lib/agentPersistence";
import { raiseAlert } from "./lib/alerts";
import { findOwnedThread, identityOrganizationId, requireOwnedThread } from "./lib/auth";
import { boundedError, ClientError } from "./lib/errors";
import { currentIdentity, dbRead, dbWrite, runMutationHandler, runQueryHandler } from "./lib/functions";
import { indexedText } from "./lib/messageTexts";
import {
  MAX_QUEUED_PROMPTS,
  promptQueueWake,
  QUEUE_HANDOFF_MS,
  queuedPromptById,
  queuedPromptContentValidator,
  queuedPromptsOf,
  sendablePrompt,
  waitingSteers,
} from "./lib/promptQueue";
import { runDefaultAction } from "./lib/runtime";
import { runsKaelHarness } from "./lib/threadHarness";
import { refreshR2FilePartUrlsFromAction } from "./messages";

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
    const reaches = runsKaelHarness(thread) ? "next_step" as const : "turn_end" as const;
    return (yield* queuedPromptsOf(thread.threadId)).map(({ promptId, text, files, contexts, error, steer }) =>
      ({ promptId, text, files, contexts, error, ...(steer ? { steer: reaches } : {}) }));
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
    if ((yield* wasSent(args)) || (yield* indexedText({ threadId: args.threadId, messageId: args.promptId }))) return true;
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

export const waitingSteersInternal = internalQuery({
  args: { threadId: v.string(), assistantMessageId: v.string(), tokenHash: v.string() },
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    const { thread } = yield* requireAgentPersistenceGrant(args);
    const steers = yield* waitingSteers(thread, args.assistantMessageId);
    return { authorId: thread.authorId, steers: steers.map(({ promptId, text, contexts, files }) => ({ promptId, text, contexts, files })) };
  })),
});

type WaitingSteer = { id: string; text: string; files: UIMessage["parts"] };
type StoredSteers = { authorId: string; steers: Array<Pick<Doc<"queuedPrompts">, "promptId" | "text" | "contexts" | "files">> };

export const waitingSteersFromAgent = action({
  args: { threadId: v.string(), assistantMessageId: v.string(), persistenceToken: v.string() },
  handler: (ctx, { persistenceToken, ...args }): Promise<WaitingSteer[]> => runDefaultAction(ctx, Effect.gen(function* () {
    const tokenHash = yield* hashAgentPersistenceToken(persistenceToken);
    const { authorId, steers }: StoredSteers = yield* runQuery(internal.promptQueue.waitingSteersInternal, { ...args, tokenHash });
    return yield* Effect.forEach(steers, ({ promptId, text, contexts, files }) =>
      Effect.map(refreshR2FilePartUrlsFromAction(authorId, files), (parts): WaitingSteer =>
        ({ id: promptId, text: appendDiffPromptContexts(text, contexts), files: parts })));
  })),
});
