import { assistantPieces } from "@kael/shared/assistant-pieces";
import { Effect, Predicate } from "effect";

import type { Id, TableNames } from "../_generated/dataModel";
import type { DatabaseReader } from "../_generated/server";
import { assistantPieceObjectKeys } from "./assistantPieces";
import { dbRead, dbWrite } from "./functions";
import { deleteR2Objects } from "./r2";

export const ACCOUNT_DELETION_BATCH = 64;
export const ACCOUNT_DELETION_SWEEP_DELAY_MS = 15 * 60_000;
export const ACCOUNT_DELETION_STALL_MS = 5 * 60_000;

type Row = { readonly _id: Id<TableNames> };

interface Doomed {
  readonly rows: ReadonlyArray<Row>;
  readonly objects: ReadonlyArray<string>;
}

const removeWithin = Effect.fnUntraced(function* (items: ReadonlyArray<Doomed>, budget: number) {
  const rows: Row[] = [];
  const objects: string[] = [];
  let spent = 0;
  for (const item of items) {
    const cost = item.rows.length + item.objects.length;
    if (spent > 0 && spent + cost > budget) break;
    rows.push(...item.rows);
    objects.push(...item.objects);
    spent += cost;
  }
  yield* Effect.forEach(rows, (row) => dbWrite((db) => db.delete(row._id)), { discard: true });
  yield* deleteR2Objects(objects);
  return spent;
});

const step = <R extends Row>(
  take: (db: DatabaseReader, authorId: string, limit: number) => Promise<R[]>,
  objects: (row: R) => ReadonlyArray<string | undefined> = () => [],
) => (authorId: string, budget: number) => Effect.flatMap(
  dbRead((db) => take(db, authorId, budget)),
  (rows) => removeWithin(rows.map((row) => ({ rows: [row], objects: objects(row).filter(Predicate.isNotUndefined) })), budget),
);

const purgeMessages = Effect.fnUntraced(function* (authorId: string, budget: number) {
  const messages = yield* dbRead((db) => db.query("messages").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(budget));
  const first = messages[0];
  const firstObjects = first ? assistantPieceObjectKeys(first) : [];
  if (first && firstObjects.length >= budget) {
    yield* dbWrite((db) => db.patch(first._id, { partsPieces: assistantPieces(first).slice(budget), partsOpenPiece: undefined }));
    yield* deleteR2Objects(firstObjects.slice(0, budget));
    return budget;
  }
  return yield* removeWithin(messages.map((message) => ({ rows: [message], objects: assistantPieceObjectKeys(message) })), budget);
});

const purgeThreads = Effect.fnUntraced(function* (authorId: string, budget: number) {
  const threads = yield* dbRead((db) => db.query("threads").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(budget));
  const items = yield* Effect.forEach(threads, (thread) => Effect.map(
    dbRead((db) => db.query("threadEnvironments").withIndex("by_thread_id", (q) => q.eq("threadId", thread.threadId)).take(budget)),
    (environments): Doomed => ({ rows: environments.length < budget ? [...environments, thread] : environments, objects: [] }),
  ));
  return yield* removeWithin(items, budget);
});

const purgeProjects = Effect.fnUntraced(function* (authorId: string, budget: number) {
  const projects = yield* dbRead((db) => db.query("projects").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(budget));
  const items = yield* Effect.forEach(projects, (project) => Effect.map(
    Effect.all([
      dbRead((db) => db.query("projectEnvironments").withIndex("by_project_id", (q) => q.eq("projectId", project.projectId)).take(budget)),
      dbRead((db) => db.query("threadEnvironments").withIndex("by_project_id", (q) => q.eq("projectId", project.projectId)).take(budget)),
    ]),
    ([environments, threadEnvironments]): Doomed => ({
      rows: environments.length < budget && threadEnvironments.length < budget
        ? [...environments, ...threadEnvironments, project]
        : [...environments, ...threadEnvironments],
      objects: [],
    }),
  ));
  return yield* removeWithin(items, budget);
});

const ACCOUNT_STEPS = [
  purgeMessages,
  step((db, authorId, limit) => db.query("automations").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit)),
  step((db, authorId, limit) => db.query("automationRuns").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit)),
  step((db, authorId, limit) => db.query("pushDevices").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit)),
  step((db, authorId, limit) => db.query("queuedPrompts").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit)),
  step((db, authorId, limit) => db.query("messageTexts").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit)),
  step(
    (db, authorId, limit) => db.query("recordingArtifacts").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit),
    (recording) => [recording.r2Key],
  ),
  step((db, authorId, limit) => db.query("threadPullRequests").withIndex("by_author_project_number", (q) => q.eq("authorId", authorId)).take(limit)),
  step((db, authorId, limit) => db.query("gitOperations").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit)),
  purgeThreads,
  step(
    (db, authorId, limit) => db.query("driveVersions").withIndex("by_author_created", (q) => q.eq("authorId", authorId)).take(limit),
    (version) => [version.r2Key],
  ),
  step(
    (db, authorId, limit) => db.query("driveFiles").withIndex("by_author_drive_path", (q) => q.eq("authorId", authorId)).take(limit),
    (file) => [file.r2Key],
  ),
  step(
    (db, authorId, limit) => db.query("issuedUploads").withIndex("by_author_created", (q) => q.eq("authorId", authorId)).take(limit),
    (upload) => [upload.key],
  ),
  step(
    (db, authorId, limit) => db.query("uploadedImages").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit),
    (image) => [image.key],
  ),
  step((db, authorId, limit) => db.query("agentRunMetrics").withIndex("by_user_role_created", (q) => q.eq("userId", authorId)).take(limit)),
  step(
    (db, authorId, limit) => db.query("userSettings").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit),
    (settings) => settings.wallpaperKeys ?? [],
  ),
  step((db, authorId, limit) => db.query("sandboxKeys").withIndex("by_author_backend", (q) => q.eq("authorId", authorId)).take(limit)),
  step((db, authorId, limit) => db.query("sailAccounts").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit)),
  step((db, authorId, limit) => db.query("boatAccounts").withIndex("by_author", (q) => q.eq("authorId", authorId)).take(limit)),
  purgeProjects,
];

export const purgeAccountBatch = Effect.fnUntraced(function* (authorId: string, budget: number) {
  let spent = 0;
  for (const purge of ACCOUNT_STEPS) {
    if (spent >= budget) break;
    spent += yield* purge(authorId, budget - spent);
  }
  return spent;
});
