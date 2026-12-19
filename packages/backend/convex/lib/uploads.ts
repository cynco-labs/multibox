import { Clock, Effect } from "effect";

import type { Doc } from "../_generated/dataModel";
import { ClientError } from "./errors";
import { dbRead, dbWrite } from "./functions";

export const UPLOAD_SETTLE_MS = 60 * 60 * 1000;
export const MAX_UPLOADS_PER_HOUR = 1000;

export type UploadKind = Doc<"issuedUploads">["kind"];

export const recordIssuedUploads = Effect.fnUntraced(function* (authorId: string, kind: UploadKind, keys: ReadonlyArray<string>) {
  const now = yield* Clock.currentTimeMillis;
  const recent = yield* dbRead((db) => db
    .query("issuedUploads")
    .withIndex("by_author_created", (q) => q.eq("authorId", authorId).gt("createdAt", now - UPLOAD_SETTLE_MS))
    .take(MAX_UPLOADS_PER_HOUR));
  if (recent.length + keys.length > MAX_UPLOADS_PER_HOUR) {
    return yield* new ClientError({ code: "TOO_MANY_UPLOADS", message: "Too many uploads in the last hour. Try again later." });
  }
  yield* Effect.forEach(keys, (key) => dbWrite((db) => db.insert("issuedUploads", { authorId, kind, key, createdAt: now })), {
    discard: true,
  });
});
