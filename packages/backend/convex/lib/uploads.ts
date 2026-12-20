import { Clock, Effect } from "effect";

import type { Doc } from "../_generated/dataModel";
import { dbWrite } from "./functions";
import { consumeRateLimit } from "./rateLimits";

export const UPLOAD_SETTLE_MS = 60 * 60 * 1000;

export type UploadKind = Doc<"issuedUploads">["kind"];

export const recordIssuedUploads = Effect.fnUntraced(function* (authorId: string, kind: UploadKind, keys: ReadonlyArray<string>) {
  yield* consumeRateLimit(kind === "drive" ? "driveUpload" : "imageUpload", authorId, keys.length);
  const now = yield* Clock.currentTimeMillis;
  yield* Effect.forEach(keys, (key) => dbWrite((db) => db.insert("issuedUploads", { authorId, kind, key, createdAt: now })), {
    discard: true,
  });
});
