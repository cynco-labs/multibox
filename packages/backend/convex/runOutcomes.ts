import { v } from "convex/values";
import { Clock, Effect } from "effect";

import { internal } from "./_generated/api";
import { internalMutation, query } from "./_generated/server";
import { dbRead, dbWrite, runMutationHandler, runQueryHandler, withMutationCtx } from "./lib/functions";
import {
  RUN_OUTCOME_PRUNE_BATCH,
  RUN_OUTCOME_RETENTION_MS,
  RUN_OUTCOME_WINDOW_MS,
  runOutcomeSummaryValidator,
  summarizeRunOutcomes,
} from "./lib/runOutcomes";
import { requireServer } from "./lib/serverIdentity";

export const recent = query({
  args: {},
  returns: runOutcomeSummaryValidator,
  handler: (ctx) => runQueryHandler(ctx, Effect.gen(function* () {
    yield* requireServer;
    const since = (yield* Clock.currentTimeMillis) - RUN_OUTCOME_WINDOW_MS;
    const rows = yield* dbRead((db) => db
      .query("runOutcomes")
      .withIndex("by_at", (q) => q.gte("at", since))
      .collect());
    return summarizeRunOutcomes(rows);
  })),
});

export const pruneInternal = internalMutation({
  args: {},
  returns: v.null(),
  handler: (ctx): Promise<null> => runMutationHandler(ctx, Effect.gen(function* () {
    const before = (yield* Clock.currentTimeMillis) - RUN_OUTCOME_RETENTION_MS;
    const expired = yield* dbRead((db) => db
      .query("runOutcomes")
      .withIndex("by_at", (q) => q.lt("at", before))
      .take(RUN_OUTCOME_PRUNE_BATCH));
    yield* Effect.forEach(expired, (row) => dbWrite((db) => db.delete(row._id)), { concurrency: "unbounded", discard: true });
    if (expired.length === RUN_OUTCOME_PRUNE_BATCH) {
      yield* withMutationCtx((ctx): Promise<unknown> => ctx.scheduler.runAfter(0, internal.runOutcomes.pruneInternal, {}));
    }
    return null;
  })),
});
