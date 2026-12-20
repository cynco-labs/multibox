import { SANDBOX_BACKEND_LABELS, type ApiKeyBackend } from "@multibox/shared/sandbox-backends";
import { v } from "convex/values";
import { Clock, Effect, Option } from "effect";

import { internal } from "./_generated/api";
import { action, internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { runMutation, runQuery } from "./lib/action";
import { hashAgentPersistenceToken, requireAgentPersistenceGrant } from "./lib/agentPersistence";
import { ClientError, reportAs } from "./lib/errors";
import { currentUserId, dbRead, dbWrite, runMutationHandler, runQueryHandler } from "./lib/functions";
import { runDefaultAction } from "./lib/runtime";
import { apiKeyBackendValidator } from "./lib/sandboxBackends";
import { apiKeyFor, KEY_PATTERNS, keyIdentity, sealApiKey } from "./lib/sandboxKeys";
import { serverActingUser } from "./lib/serverIdentity";
import { findUserSettings, saveUserSettings } from "./lib/userSettings";

const MIGRATION_BATCH = 100;

const findKey = (authorId: string, backend: ApiKeyBackend) =>
  dbRead((db) => db.query("sandboxKeys").withIndex("by_author_backend", (q) => q.eq("authorId", authorId).eq("backend", backend)).unique());

const reportKey = reportAs("SANDBOX_KEY_FAILED");

const saveKey = Effect.fn("SandboxKeys.save")(function* (authorId: string, backend: ApiKeyBackend, apiKey: string) {
  const key = apiKey.trim();
  const label = SANDBOX_BACKEND_LABELS[backend];
  if (!KEY_PATTERNS[backend].pattern.test(key)) {
    return yield* new ClientError({
      code: "SANDBOX_KEY_INVALID",
      message: `That doesn't look like a ${label} API key. ${label} keys start with ${KEY_PATTERNS[backend].prefix}.`,
    });
  }
  const identity = yield* keyIdentity(backend, key);
  if (!identity.ok) {
    yield* Effect.logWarning("Could not verify a sandbox API key").pipe(Effect.annotateLogs({ backend, rejected: identity.rejected }));
    return yield* new ClientError(identity.rejected
      ? { code: "SANDBOX_KEY_REJECTED", message: identity.message ?? `${label} rejected this API key. Check it in your ${label} dashboard and try again.` }
      : { code: "SANDBOX_KEY_UNVERIFIED", message: `Could not reach ${label} to check this key. Try again in a moment.` });
  }
  const sealedKey = yield* sealApiKey(backend, key, authorId);
  yield* runMutation(internal.sandboxKeys.saveInternal, { authorId, backend, sealedKey, keyHint: key.slice(-4), account: identity.account });
  yield* Effect.logInfo("Saved a sandbox API key").pipe(Effect.annotateLogs({ backend }));
  return null;
}, (effect, authorId) => Effect.annotateLogs(effect, { authorId }));

const agentApiKey = Effect.fn("SandboxKeys.apiKeyFromAgent")(function* (args: {
  threadId: string;
  persistenceToken: string;
  assistantMessageId: string;
  backend: ApiKeyBackend;
}) {
  const authorId = yield* runQuery(internal.sandboxKeys.agentAuthorInternal, {
    threadId: args.threadId,
    assistantMessageId: args.assistantMessageId,
    tokenHash: yield* hashAgentPersistenceToken(args.persistenceToken),
  });
  return Option.getOrNull(yield* apiKeyFor(authorId, args.backend));
}, (effect, args) => Effect.annotateLogs(effect, { threadId: args.threadId, backend: args.backend }));

const keyStatusValidator = v.union(
  v.object({ connected: v.literal(false) }),
  v.object({ connected: v.literal(true), keyHint: v.string(), account: v.string() }),
);

export const status = query({
  args: {},
  returns: v.object({ sail: keyStatusValidator, boxcompute: keyStatusValidator, bruny: keyStatusValidator }),
  handler: (ctx) => runQueryHandler(ctx, Effect.gen(function* () {
    const authorId = yield* currentUserId;
    const rows = yield* dbRead((db) => db.query("sandboxKeys").withIndex("by_author_backend", (q) => q.eq("authorId", authorId)).collect());
    const statusOf = (backend: ApiKeyBackend) => {
      const row = rows.find((candidate) => candidate.backend === backend);
      return row ? { connected: true as const, keyHint: row.keyHint, account: row.account } : { connected: false as const };
    };
    return { sail: statusOf("sail"), boxcompute: statusOf("boxcompute"), bruny: statusOf("bruny") };
  })),
});

export const save = action({
  args: { backend: apiKeyBackendValidator, apiKey: v.string() },
  returns: v.null(),
  handler: (ctx, { backend, apiKey }): Promise<null> => runDefaultAction(ctx, currentUserId.pipe(
    Effect.flatMap((authorId) => saveKey(authorId, backend, apiKey)),
    reportKey,
  )),
});

export const remove = mutation({
  args: { backend: apiKeyBackendValidator },
  returns: v.null(),
  handler: (ctx, { backend }) => runMutationHandler(ctx, Effect.gen(function* () {
    const authorId = yield* currentUserId;
    const row = yield* findKey(authorId, backend);
    if (row) yield* dbWrite((db) => db.delete(row._id));
    const settings = yield* findUserSettings(authorId);
    if (settings?.sandboxBackend === backend) yield* saveUserSettings(authorId, settings, { sandboxBackend: "boat" });
    return null;
  })),
});

export const apiKey = action({
  args: { backend: apiKeyBackendValidator },
  returns: v.union(v.string(), v.null()),
  handler: (ctx, { backend }): Promise<string | null> => runDefaultAction(ctx, serverActingUser.pipe(
    Effect.flatMap((authorId) => apiKeyFor(authorId, backend)),
    Effect.map(Option.getOrNull),
    reportKey,
  )),
});

export const apiKeyFromAgent = action({
  args: {
    threadId: v.string(),
    persistenceToken: v.string(),
    assistantMessageId: v.string(),
    backend: apiKeyBackendValidator,
  },
  returns: v.union(v.string(), v.null()),
  handler: (ctx, args): Promise<string | null> => runDefaultAction(ctx, agentApiKey(args).pipe(reportKey)),
});

export const agentAuthorInternal = internalQuery({
  args: { threadId: v.string(), tokenHash: v.string(), assistantMessageId: v.string() },
  returns: v.string(),
  handler: (ctx, args) => runQueryHandler(ctx, Effect.map(requireAgentPersistenceGrant(args), ({ thread }) => thread.authorId)),
});

export const sealedKeyInternal = internalQuery({
  args: { authorId: v.string(), backend: apiKeyBackendValidator },
  returns: v.union(v.string(), v.null()),
  handler: (ctx, { authorId, backend }) => runQueryHandler(ctx, Effect.map(findKey(authorId, backend), (row) => row?.sealedKey ?? null)),
});

export const authorsWithKeyInternal = internalQuery({
  args: { backend: apiKeyBackendValidator },
  returns: v.array(v.string()),
  handler: (ctx, { backend }) => runQueryHandler(ctx, Effect.map(
    dbRead((db) => db.query("sandboxKeys").withIndex("by_backend", (q) => q.eq("backend", backend)).collect()),
    (rows) => rows.map((row) => row.authorId),
  )),
});

export const saveInternal = internalMutation({
  args: { authorId: v.string(), backend: apiKeyBackendValidator, sealedKey: v.string(), keyHint: v.string(), account: v.string() },
  returns: v.null(),
  handler: (ctx, { authorId, backend, ...fields }) => runMutationHandler(ctx, Effect.gen(function* () {
    const existing = yield* findKey(authorId, backend);
    const updatedAt = yield* Clock.currentTimeMillis;
    if (existing) yield* dbWrite((db) => db.patch(existing._id, { ...fields, updatedAt }));
    else yield* dbWrite((db) => db.insert("sandboxKeys", { authorId, backend, ...fields, updatedAt }));
    const settings = yield* findUserSettings(authorId);
    if (!settings?.sandboxBackend) yield* saveUserSettings(authorId, settings, { sandboxBackend: backend });
    return null;
  })),
});

export const migrateSailAccounts = internalAction({
  args: {},
  returns: v.number(),
  handler: (ctx): Promise<number> => runDefaultAction(ctx, Effect.gen(function* () {
    let moved = 0;
    while (true) {
      const batch = yield* runMutation(internal.sandboxKeys.migrateSailAccountsInternal, {});
      moved += batch.moved;
      if (!batch.remaining) return moved;
    }
  })),
});

export const migrateSailAccountsInternal = internalMutation({
  args: {},
  returns: v.object({ moved: v.number(), remaining: v.boolean() }),
  handler: (ctx) => runMutationHandler(ctx, Effect.gen(function* () {
    const legacy = yield* dbRead((db) => db.query("sailAccounts").take(MIGRATION_BATCH + 1));
    for (const row of legacy.slice(0, MIGRATION_BATCH)) {
      if (!(yield* findKey(row.authorId, "sail"))) {
        yield* dbWrite((db) => db.insert("sandboxKeys", {
          authorId: row.authorId,
          backend: "sail",
          sealedKey: row.sealedKey,
          keyHint: row.keyHint,
          account: row.orgId,
          updatedAt: row.updatedAt,
        }));
      }
      const settings = yield* findUserSettings(row.authorId);
      if (!settings?.sandboxBackend) yield* saveUserSettings(row.authorId, settings, { sandboxBackend: "sail" });
      yield* dbWrite((db) => db.delete(row._id));
    }
    return { moved: Math.min(legacy.length, MIGRATION_BATCH), remaining: legacy.length > MIGRATION_BATCH };
  })),
});
