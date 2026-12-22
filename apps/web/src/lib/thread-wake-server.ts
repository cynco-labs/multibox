import "@tanstack/react-start/server-only";

import { api } from "@kael/backend/convex/_generated/api";
import type { UIMessage } from "ai";
import { Clock, Effect, Schedule } from "effect";
import { nanoid } from "nanoid";

import { startThreadAgentTurn } from "#/lib/agent-turn-start-server";
import { ApiError } from "#/lib/api-route-server";
import { ConvexServer } from "#/lib/convex-server";
import { failureMessage } from "#/lib/pilot-server";

export interface ThreadWake<E, R> {
  readonly name: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly text: string;
  readonly metadata: UIMessage["metadata"];
  readonly staleCode: string;
  readonly undo: (messageId: string, failure: unknown) => Effect.Effect<unknown, E, R>;
  readonly retry?: (() => Promise<unknown>) | undefined;
  readonly failure: string;
}

export const wakeThread = Effect.fn("wakeThread")(function* <E, R>(wake: ThreadWake<E, R>) {
  const messageId = nanoid();
  const started = yield* Effect.result(startThreadAgentTurn({ projectId: wake.projectId, threadId: wake.threadId }, {
    message: { id: messageId, role: "user", parts: [{ type: "text", text: wake.text }], metadata: wake.metadata },
  }));
  if (started._tag === "Success") return "started";
  const { failure } = started;
  if (failure instanceof ApiError && (failure.code === "AGENT_RUN_ACTIVE" || failure.code === wake.staleCode)) return "skipped";
  yield* Effect.logWarning("A thread could not start an automatic turn", failure).pipe(Effect.annotateLogs({ wake: wake.name }));
  yield* wake.undo(messageId, failure);
  const { retry } = wake;
  const rescheduled = retry !== undefined && (yield* Effect.tryPromise(retry).pipe(
    Effect.retry({ times: 2, schedule: Schedule.exponential("1 second") }),
    Effect.as(true),
    Effect.catch((error) => Effect.as(Effect.logWarning("Could not schedule another try for an automatic turn", error), false)),
  ));
  if (rescheduled) return "retrying";
  yield* ConvexServer.use((convex) => Effect.gen(function* () {
    yield* convex.mutation(api.threads.recordAgentRunIssue, {
      threadId: wake.threadId,
      neverLaunched: true,
      issue: {
        runId: `${wake.name}-${nanoid()}`,
        message: `${wake.failure}: ${failureMessage(failure, "check its model connection and its machine.")}`,
        occurredAt: yield* Clock.currentTimeMillis,
      },
    });
  }));
  return "failed";
});
