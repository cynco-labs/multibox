import { v } from "convex/values";
import { Clock, Effect } from "effect";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import {
  ACCOUNT_DELETION_BATCH,
  ACCOUNT_DELETION_STALL_MS,
  ACCOUNT_DELETION_SWEEP_DELAY_MS,
  purgeAccountBatch,
} from "./lib/accountDeletion";
import type { ConvexFailure } from "./lib/errors";
import { projectSnapshots } from "./lib/threadMachine";
import {
  dbRead,
  dbWrite,
  type MutationContext,
  type MutationServices,
  runMutationHandler,
  runQueryHandler,
  withMutationCtx,
} from "./lib/functions";
import { resetUserRateLimits } from "./lib/rateLimits";
import { serverActingUser } from "./lib/serverIdentity";

const RESUME_LIMIT = 20;
const MACHINE_PAGE = 100;

const findDeletion = (authorId: string) =>
  dbRead((db) => db.query("accountDeletions").withIndex("by_author", (q) => q.eq("authorId", authorId)).unique());

const schedulePurge = (delayMs: number, authorId: string, chainId: string): Effect.Effect<void, ConvexFailure, MutationContext> =>
  Effect.asVoid(withMutationCtx((ctx) => ctx.scheduler.runAfter(delayMs, internal.accountDeletion.purgeInternal, { authorId, chainId })));

const restartChain = Effect.fnUntraced(function* (
  deletion: Doc<"accountDeletions">,
  batchSize: number,
  now: number,
): Effect.fn.Return<void, ConvexFailure, MutationServices> {
  const chainId = crypto.randomUUID();
  yield* dbWrite((db) => db.patch(deletion._id, { chainId, batchSize, nextRunAt: now }));
  yield* schedulePurge(0, deletion.authorId, chainId);
});

export const startAccountDeletion = Effect.fnUntraced(function* (authorId: string): Effect.fn.Return<void, ConvexFailure, MutationServices> {
  const now = yield* Clock.currentTimeMillis;
  const existing = yield* findDeletion(authorId);
  if (existing) {
    if (existing.nextRunAt >= now - ACCOUNT_DELETION_STALL_MS) return;
    return yield* restartChain(existing, existing.batchSize, now);
  }
  const chainId = crypto.randomUUID();
  yield* dbWrite((db) => db.insert("accountDeletions", {
    authorId,
    chainId,
    batchSize: ACCOUNT_DELETION_BATCH,
    requestedAt: now,
    nextRunAt: now,
  }));
  yield* schedulePurge(0, authorId, chainId);
});

export const start = mutation({
  args: {},
  returns: v.null(),
  handler: (ctx): Promise<null> => runMutationHandler(ctx, Effect.gen(function* () {
    yield* startAccountDeletion(yield* serverActingUser);
    return null;
  })),
});

export const purgeInternal = internalMutation({
  args: { authorId: v.string(), chainId: v.string() },
  returns: v.null(),
  handler: (ctx, { authorId, chainId }): Promise<null> => runMutationHandler(ctx, Effect.gen(function* () {
    const deletion = yield* findDeletion(authorId);
    if (!deletion || deletion.chainId !== chainId) return null;
    const now = yield* Clock.currentTimeMillis;
    const spent = yield* purgeAccountBatch(authorId, deletion.batchSize);
    if (spent > 0) {
      yield* dbWrite((db) => db.patch(deletion._id, { nextRunAt: now }));
      yield* schedulePurge(0, authorId, chainId);
      return null;
    }
    if (deletion.sweepAt !== undefined && deletion.sweepAt <= now) {
      yield* resetUserRateLimits(authorId);
      yield* dbWrite((db) => db.delete(deletion._id));
      return null;
    }
    const sweepAt = deletion.sweepAt ?? now + ACCOUNT_DELETION_SWEEP_DELAY_MS;
    yield* dbWrite((db) => db.patch(deletion._id, { nextRunAt: sweepAt, sweepAt }));
    yield* schedulePurge(sweepAt - now, authorId, chainId);
    return null;
  })),
});

export const resumeStalledInternal = internalMutation({
  args: {},
  returns: v.null(),
  handler: (ctx): Promise<null> => runMutationHandler(ctx, Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const stalled = yield* dbRead((db) => db
      .query("accountDeletions")
      .withIndex("by_next_run", (q) => q.lt("nextRunAt", now - ACCOUNT_DELETION_STALL_MS))
      .take(RESUME_LIMIT));
    yield* Effect.forEach(stalled, (deletion) => restartChain(deletion, Math.max(1, Math.floor(deletion.batchSize / 2)), now), {
      discard: true,
    });
    return null;
  })),
});

const machinePage = v.object({
  sandboxIds: v.array(v.string()),
  snapshots: v.array(v.string()),
  cursor: v.string(),
  isDone: v.boolean(),
});

const pageArgs = { authorId: v.string(), cursor: v.union(v.string(), v.null()) };

export const threadMachinesInternal = internalQuery({
  args: pageArgs,
  returns: machinePage,
  handler: (ctx, { authorId, cursor }) => runQueryHandler(ctx, Effect.map(
    dbRead((db) => db.query("threads").withIndex("by_author", (q) => q.eq("authorId", authorId)).paginate({ cursor, numItems: MACHINE_PAGE })),
    (page) => ({
      sandboxIds: page.page.flatMap((thread) => thread.sandboxId ? [thread.sandboxId] : []),
      snapshots: [],
      cursor: page.continueCursor,
      isDone: page.isDone,
    }),
  )),
});

export const projectMachinesInternal = internalQuery({
  args: pageArgs,
  returns: machinePage,
  handler: (ctx, { authorId, cursor }) => runQueryHandler(ctx, Effect.map(
    dbRead((db) => db.query("projects").withIndex("by_author", (q) => q.eq("authorId", authorId)).paginate({ cursor, numItems: MACHINE_PAGE })),
    (page) => ({
      sandboxIds: page.page.flatMap((project) => project.sandboxId ? [project.sandboxId] : []),
      snapshots: page.page.flatMap(projectSnapshots).map(({ snapshotId }) => snapshotId),
      cursor: page.continueCursor,
      isDone: page.isDone,
    }),
  )),
});
