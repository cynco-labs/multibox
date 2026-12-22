import type { ThreadAlertKind } from "@kael/shared/thread-alert";
import { v } from "convex/values";
import { Clock, Effect } from "effect";

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { dbRead, dbWrite, withMutationCtx } from "./functions";

export const threadAlertKindValidator = v.union(v.literal("finished"), v.literal("failed"), v.literal("needs_you"));

export const threadAlertValidator = v.object({ kind: threadAlertKindValidator, at: v.number() });

export const raiseAlert = Effect.fnUntraced(function* (thread: Doc<"threads">, kind: ThreadAlertKind) {
  if (thread.parentThreadId || thread.subagent) return;
  const at = yield* Clock.currentTimeMillis;
  yield* dbWrite((db) => db.patch(thread._id, { alert: { kind, at }, unreadAt: at }));
  const devices = yield* dbRead((db) => db
    .query("pushDevices")
    .withIndex("by_author", (q) => q.eq("authorId", thread.authorId))
    .collect());
  if (devices.length === 0) return;
  yield* withMutationCtx((ctx): Promise<unknown> => ctx.scheduler.runAfter(0, internal.pushDevices.sendAlertInternal, {
    tokens: devices.map((device) => device.token),
    kind,
    title: thread.title,
    projectId: thread.projectId,
    threadId: thread.threadId,
  }));
});
