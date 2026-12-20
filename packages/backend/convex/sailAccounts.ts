import { v } from "convex/values";
import { Clock, Effect, Option } from "effect";

import { internal } from "./_generated/api";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { runMutation, runQuery } from "./lib/action";
import { hashAgentPersistenceToken, requireAgentPersistenceGrant } from "./lib/agentPersistence";
import { ClientError, reportAs } from "./lib/errors";
import { currentIdentity, currentUserId, dbRead, dbWrite, runMutationHandler, runQueryHandler } from "./lib/functions";
import { runDefaultAction } from "./lib/runtime";
import { sailIdentity, sailKeyFor, sealSailKey } from "./lib/sailKey";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";

const KEY_PATTERN = /^sk_[A-Za-z0-9_-]{8,500}$/;

const findAccount = (authorId: string) =>
  dbRead((db) => db.query("sailAccounts").withIndex("by_author", (q) => q.eq("authorId", authorId)).unique());

const reportSail = reportAs("SAIL_CONNECTION_FAILED");

const serverActingUser = Effect.gen(function* () {
  const identity = yield* currentIdentity;
  if (identity?.issuer !== MULTIBOX_SERVER_ISSUER || identity.subject === MULTIBOX_SERVER_SUBJECT) {
    return yield* new ClientError({ code: "UNAUTHORIZED" });
  }
  return identity.subject;
});

const saveKey = Effect.fn("SailAccounts.save")(function* (authorId: string, apiKey: string) {
  const key = apiKey.trim();
  if (!KEY_PATTERN.test(key)) {
    return yield* new ClientError({ code: "SAIL_KEY_INVALID", message: "That doesn't look like a Sail API key. Sail keys start with sk_." });
  }
  const identity = yield* sailIdentity(key);
  if (!identity.ok) {
    yield* Effect.logWarning("Could not verify a Sail API key").pipe(Effect.annotateLogs({ rejected: identity.rejected }));
    return yield* new ClientError(identity.rejected
      ? { code: "SAIL_KEY_REJECTED", message: "Sail rejected this API key. Check it in the Sail dashboard and try again." }
      : { code: "SAIL_UNAVAILABLE", message: "Could not reach Sail to check this key. Try again in a moment." });
  }
  const sealedKey = yield* sealSailKey(key, authorId);
  yield* runMutation(internal.sailAccounts.saveInternal, { authorId, sealedKey, keyHint: key.slice(-4), orgId: identity.orgId });
  yield* Effect.logInfo("Saved a Sail API key");
  return null;
}, (effect, authorId) => Effect.annotateLogs(effect, { authorId }));

const agentApiKey = Effect.fn("SailAccounts.apiKeyFromAgent")(function* (args: {
  threadId: string;
  persistenceToken: string;
  assistantMessageId: string;
}) {
  const authorId = yield* runQuery(internal.sailAccounts.agentAuthorInternal, {
    threadId: args.threadId,
    assistantMessageId: args.assistantMessageId,
    tokenHash: yield* hashAgentPersistenceToken(args.persistenceToken),
  });
  return Option.getOrNull(yield* sailKeyFor(authorId));
}, (effect, args) => Effect.annotateLogs(effect, { threadId: args.threadId }));

export const status = query({
  args: {},
  returns: v.union(
    v.object({ connected: v.literal(false) }),
    v.object({ connected: v.literal(true), keyHint: v.string(), orgId: v.string() }),
  ),
  handler: (ctx) => runQueryHandler(ctx, Effect.gen(function* () {
    const account = yield* findAccount(yield* currentUserId);
    if (!account) return { connected: false as const };
    return { connected: true as const, keyHint: account.keyHint, orgId: account.orgId };
  })),
});

export const save = action({
  args: { apiKey: v.string() },
  returns: v.null(),
  handler: (ctx, { apiKey }): Promise<null> => runDefaultAction(ctx, currentUserId.pipe(
    Effect.flatMap((authorId) => saveKey(authorId, apiKey)),
    reportSail,
  )),
});

export const remove = mutation({
  args: {},
  returns: v.null(),
  handler: (ctx) => runMutationHandler(ctx, Effect.gen(function* () {
    const account = yield* findAccount(yield* currentUserId);
    if (account) yield* dbWrite((db) => db.delete(account._id));
    return null;
  })),
});

export const apiKey = action({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: (ctx): Promise<string | null> => runDefaultAction(ctx, serverActingUser.pipe(
    Effect.flatMap(sailKeyFor),
    Effect.map(Option.getOrNull),
    reportSail,
  )),
});

export const apiKeyFromAgent = action({
  args: {
    threadId: v.string(),
    persistenceToken: v.string(),
    assistantMessageId: v.string(),
  },
  returns: v.union(v.string(), v.null()),
  handler: (ctx, args): Promise<string | null> => runDefaultAction(ctx, agentApiKey(args).pipe(reportSail)),
});

export const agentAuthorInternal = internalQuery({
  args: { threadId: v.string(), tokenHash: v.string(), assistantMessageId: v.string() },
  returns: v.string(),
  handler: (ctx, args) => runQueryHandler(ctx, Effect.map(requireAgentPersistenceGrant(args), ({ thread }) => thread.authorId)),
});

export const sealedKeyInternal = internalQuery({
  args: { authorId: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: (ctx, { authorId }) => runQueryHandler(ctx, Effect.map(findAccount(authorId), (account) => account?.sealedKey ?? null)),
});

export const saveInternal = internalMutation({
  args: { authorId: v.string(), sealedKey: v.string(), keyHint: v.string(), orgId: v.string() },
  returns: v.null(),
  handler: (ctx, { authorId, ...fields }) => runMutationHandler(ctx, Effect.gen(function* () {
    const existing = yield* findAccount(authorId);
    const updatedAt = yield* Clock.currentTimeMillis;
    if (existing) yield* dbWrite((db) => db.patch(existing._id, { ...fields, updatedAt }));
    else yield* dbWrite((db) => db.insert("sailAccounts", { authorId, ...fields, updatedAt }));
    return null;
  })),
});
