import { MAX_INPUT_OPTIONS, MAX_INPUT_QUESTIONS, MIN_INPUT_OPTIONS } from "@kael/shared/input-request";
import { activeRun } from "@kael/shared/thread-run";
import { v } from "convex/values";
import { Clock, Effect } from "effect";

import { internal } from "./_generated/api";
import { action, internalMutation, mutation } from "./_generated/server";
import { runMutation } from "./lib/action";
import { hashAgentPersistenceToken, requireAgentPersistenceGrant } from "./lib/agentPersistence";
import { requireOwnedThread } from "./lib/auth";
import { ClientError } from "./lib/errors";
import { dbWrite, runMutationHandler } from "./lib/functions";
import { inputQuestionValidator } from "./lib/inputRequest";
import { runDefaultAction } from "./lib/runtime";

const askArgs = { threadId: v.string(), assistantMessageId: v.string(), questions: v.array(inputQuestionValidator) };

export const askFromAgentInternal = internalMutation({
  args: { ...askArgs, tokenHash: v.string() },
  returns: v.boolean(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const { thread } = yield* requireAgentPersistenceGrant(args);
    const run = activeRun(thread);
    if (run?.assistantMessageId !== args.assistantMessageId || run.stopped) return false;
    if (thread.subagent || thread.pilotThreadId) {
      return yield* new ClientError({ code: "INPUT_REQUEST_NOT_ALLOWED", message: "This thread asks the agent that started it, not the user." });
    }
    const valid = args.questions.length > 0 && args.questions.length <= MAX_INPUT_QUESTIONS && args.questions.every(({ question, options }) =>
      question.trim() && options.length >= MIN_INPUT_OPTIONS && options.length <= MAX_INPUT_OPTIONS && options.every(({ label }) => label.trim()));
    if (!valid) return yield* new ClientError({ code: "INVALID_INPUT_REQUEST" });
    const askedAt = yield* Clock.currentTimeMillis;
    yield* dbWrite((db) => db.patch(thread._id, {
      inputRequest: { requestId: crypto.randomUUID(), assistantMessageId: args.assistantMessageId, questions: args.questions, askedAt },
    }));
    return true;
  })),
});

export const askFromAgent = action({
  args: { ...askArgs, persistenceToken: v.string() },
  returns: v.boolean(),
  handler: (ctx, { persistenceToken, ...args }): Promise<boolean> => runDefaultAction(ctx, Effect.gen(function* () {
    return yield* runMutation(internal.inputRequests.askFromAgentInternal, {
      ...args,
      tokenHash: yield* hashAgentPersistenceToken(persistenceToken),
    });
  })),
});

export const dismiss = mutation({
  args: { threadId: v.string(), requestId: v.string() },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const thread = yield* requireOwnedThread(args.threadId);
    if (thread.inputRequest?.requestId === args.requestId) {
      yield* dbWrite((db) => db.patch(thread._id, { inputRequest: undefined }));
    }
    return null;
  })),
});
