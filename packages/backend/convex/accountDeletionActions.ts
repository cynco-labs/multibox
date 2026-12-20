"use node";

import { type SandboxError, Sandboxes } from "@multibox/agent/sandbox";
import { v } from "convex/values";
import { Duration, Effect, Ref } from "effect";

import { internal } from "./_generated/api";
import { action } from "./_generated/server";
import { type ActionContext, runMutation, runQuery } from "./lib/action";
import { BoatOAuth } from "./lib/boatOAuth";
import type { ConvexFailure } from "./lib/errors";
import { runNodeAction } from "./lib/nodeRuntime";
import { serverActingUser } from "./lib/serverIdentity";

const MACHINE_CONCURRENCY = 4;
const MACHINE_BUDGET = Duration.seconds(60);

interface MachinePage {
  readonly sandboxIds: ReadonlyArray<string>;
  readonly snapshots: ReadonlyArray<string>;
  readonly cursor: string;
  readonly isDone: boolean;
}

const allPages = Effect.fnUntraced(function* (
  page: (cursor: string | null) => Effect.Effect<MachinePage, ConvexFailure, ActionContext>,
) {
  const sandboxIds: string[] = [];
  const snapshots: string[] = [];
  let cursor: string | null = null;
  while (true) {
    const next: MachinePage = yield* page(cursor);
    sandboxIds.push(...next.sandboxIds);
    snapshots.push(...next.snapshots);
    if (next.isDone) return { sandboxIds, snapshots };
    cursor = next.cursor;
  }
});

export interface ReleasedMachines {
  readonly machines: number;
  readonly failed: number;
}

export const releaseAccountMachines = Effect.fn("AccountDeletion.releaseMachines")(function* (
  authorId: string,
): Effect.fn.Return<ReleasedMachines, ConvexFailure, ActionContext | Sandboxes | BoatOAuth> {
  const [threads, projects] = yield* Effect.all([
    allPages((cursor) => runQuery(internal.accountDeletion.threadMachinesInternal, { authorId, cursor })),
    allPages((cursor) => runQuery(internal.accountDeletion.projectMachinesInternal, { authorId, cursor })),
  ]);
  const removed = yield* Ref.make(0);
  const attempt = (what: string, remove: Effect.Effect<void, SandboxError, Sandboxes>) => remove.pipe(
    Effect.catchReason("SandboxError", "SandboxNotFound", () => Effect.void),
    Effect.andThen(Ref.update(removed, (count) => count + 1)),
    Effect.catch((error) => Effect.logWarning(`Could not ${what} while deleting an account`, error)),
  );
  const removals = [
    ...Array.from(new Set([...threads.sandboxIds, ...projects.sandboxIds]), (sandboxId) =>
      attempt("delete a machine", Sandboxes.use((sandboxes) => sandboxes.delete(sandboxId)))),
    ...Array.from(new Set(projects.snapshots), (name) =>
      attempt("delete a setup snapshot", Sandboxes.use((sandboxes) => sandboxes.deleteSnapshot(name)))),
  ];
  yield* Effect.all(removals, { concurrency: MACHINE_CONCURRENCY, discard: true }).pipe(
    Effect.timeoutOrElse({
      duration: MACHINE_BUDGET,
      orElse: () => Effect.logWarning("Stopped deleting an account's machines after the time budget"),
    }),
  );
  const refreshToken = yield* runMutation(internal.boatAccounts.removeInternal, { authorId });
  if (refreshToken) {
    yield* BoatOAuth.use((oauth) => oauth.revoke(refreshToken)).pipe(
      Effect.catch((error) => Effect.logWarning("Could not revoke the Boat connection while deleting an account", error)),
    );
  }
  const machines = removals.length;
  return { machines, failed: machines - (yield* Ref.get(removed)) };
}, (effect, authorId) => Effect.annotateLogs(effect, { authorId }));

export const releaseMachines = action({
  args: {},
  returns: v.object({ machines: v.number(), failed: v.number() }),
  handler: (ctx): Promise<ReleasedMachines> =>
    runNodeAction(ctx, Effect.flatMap(serverActingUser, releaseAccountMachines)),
});
