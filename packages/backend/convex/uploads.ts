import { MAX_ATTACHMENT_BYTES } from "@multibox/shared/prompt-file-part";
import { v } from "convex/values";
import { Clock, Effect, Exit } from "effect";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { runMutation, runQuery, withActionCtx } from "./lib/action";
import { dbRead, dbWrite, runMutationHandler, runQueryHandler } from "./lib/functions";
import { deleteR2Objects, r2, r2ActionCtx } from "./lib/r2";
import { runDefaultAction } from "./lib/runtime";
import { recordIssuedUploads, UPLOAD_SETTLE_MS } from "./lib/uploads";

const COLLECT_BATCH = 50;

export const issueInternal = internalMutation({
  args: { authorId: v.string(), kind: v.union(v.literal("drive"), v.literal("image")), keys: v.array(v.string()) },
  handler: (ctx, args) => runMutationHandler(ctx, Effect.as(recordIssuedUploads(args.authorId, args.kind, args.keys), null)),
});

export const settledInternal = internalQuery({
  args: { before: v.number() },
  handler: (ctx, args): Promise<Array<Doc<"issuedUploads">>> => runQueryHandler(ctx, dbRead((db) => db
    .query("issuedUploads")
    .withIndex("by_created", (q) => q.lt("createdAt", args.before))
    .take(COLLECT_BATCH))),
});

const objectSize = Effect.fnUntraced(function* (key: string) {
  const synced = yield* Effect.exit(withActionCtx((ctx) => r2.syncMetadata(r2ActionCtx(ctx), key)));
  if (Exit.isFailure(synced)) return null;
  const metadata = yield* withActionCtx((ctx) => r2.getMetadata(r2ActionCtx(ctx), key));
  return metadata?.size ?? null;
});

export const collectInternal = internalAction({
  args: {},
  handler: (ctx): Promise<null> => runDefaultAction(ctx, Effect.gen(function* () {
    const before = (yield* Clock.currentTimeMillis) - UPLOAD_SETTLE_MS;
    const settled = yield* runQuery(internal.uploads.settledInternal, { before });
    const uploads = yield* Effect.forEach(settled, (upload) =>
      Effect.map(objectSize(upload.key), (size) => ({ id: upload._id, size })), { concurrency: 8 });
    yield* runMutation(internal.uploads.settleInternal, { uploads });
    if (settled.length === COLLECT_BATCH) {
      yield* withActionCtx((ctx) => ctx.scheduler.runAfter(0, internal.uploads.collectInternal, {}));
    }
    return null;
  })),
});

const settleDrive = Effect.fnUntraced(function* (key: string, size: number | null) {
  const [files, versions] = yield* Effect.all([
    dbRead((db) => db.query("driveFiles").withIndex("by_r2_key", (q) => q.eq("r2Key", key)).collect()),
    dbRead((db) => db.query("driveVersions").withIndex("by_r2_key", (q) => q.eq("r2Key", key)).collect()),
  ], { concurrency: "unbounded" });
  const rows = [...files, ...versions];
  const acceptedBytes = Math.min(...rows.map((row) => row.sizeBytes));
  if (rows.length > 0 && (size === null || size <= acceptedBytes)) return;
  yield* Effect.forEach(rows, (row) => dbWrite((db) => db.delete(row._id)), { concurrency: "unbounded", discard: true });
  yield* deleteR2Objects([key]);
});

const settleImage = Effect.fnUntraced(function* (key: string, size: number | null) {
  const claim = yield* dbRead((db) => db.query("uploadedImages").withIndex("by_key", (q) => q.eq("key", key)).unique());
  if (claim && (size === null || size <= MAX_ATTACHMENT_BYTES)) return;
  if (claim) yield* dbWrite((db) => db.delete(claim._id));
  yield* deleteR2Objects([key]);
});

export const settleInternal = internalMutation({
  args: { uploads: v.array(v.object({ id: v.id("issuedUploads"), size: v.union(v.number(), v.null()) })) },
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    yield* Effect.forEach(args.uploads, ({ id, size }) => Effect.gen(function* () {
      const upload = yield* dbRead((db) => db.get(id));
      if (!upload) return;
      yield* dbWrite((db) => db.delete(upload._id));
      yield* upload.kind === "drive" ? settleDrive(upload.key, size) : settleImage(upload.key, size);
    }), { discard: true });
    return null;
  })),
});
