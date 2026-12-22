import "@tanstack/react-start/server-only";

import { api } from "@kael/backend/convex/_generated/api";
import { Clock, Effect, Option, Schedule, Schema } from "effect";
import { nanoid } from "nanoid";

import { startThreadAgentTurn } from "#/lib/agent-turn-start-server";
import { ApiError } from "#/lib/api-route-server";
import { asOwner } from "#/lib/autopilot-server";
import { ConvexServer } from "#/lib/convex-server";
import { failureMessage } from "#/lib/pilot-server";
import { type PromptQueueSend, triggerPromptQueue } from "#/lib/prompt-queue-trigger";
import { appendDiffPromptContexts } from "@kael/shared/queued-prompt";
import { AgentModelRequest } from "#/lib/trigger-agent-contract";

export const MAX_PROMPT_QUEUE_RETRIES = 10;

const CLEARS_BY_ITSELF = new Set(["GIT_OPERATION_ACTIVE", "THREAD_MACHINE_DELETING"]);

const decodeModel = Schema.decodeUnknownOption(AgentModelRequest);

const sendNextPrompt = Effect.fn("sendNextPrompt")(function* (send: PromptQueueSend) {
  const { threadId } = send;
  const convex = yield* ConvexServer;
  const prompt = yield* convex.query(api.promptQueue.next, { threadId });
  if (!prompt) return "done";
  const { promptId } = prompt;
  const text = appendDiffPromptContexts(prompt.text, prompt.contexts);
  const started = yield* Effect.result(startThreadAgentTurn({ projectId: prompt.projectId, threadId }, {
    ...Option.getOrElse(decodeModel(prompt.model), () => ({})),
    message: { id: promptId, role: "user", parts: [...prompt.files, ...(text ? [{ type: "text" as const, text }] : [])] },
    fromQueue: true,
  }));
  if (started._tag === "Success") return "done";
  const code = started.failure instanceof ApiError ? started.failure.code : undefined;
  if (code === "AGENT_RUN_ACTIVE") return "done";
  if (code === "QUEUED_PROMPT_GONE") return "withdrawn";

  const retry = (send.retry ?? 0) + 1;
  if (code && CLEARS_BY_ITSELF.has(code) && retry <= MAX_PROMPT_QUEUE_RETRIES) {
    const rescheduled = yield* Effect.tryPromise(() => triggerPromptQueue({ ...send, retry })).pipe(
      Effect.retry({ times: 2, schedule: Schedule.exponential("1 second") }),
      Effect.as(true),
      Effect.catch((error) => Effect.as(Effect.logWarning("Could not schedule another try for a queued message", error), false)),
    );
    if (rescheduled) return "done";
  }

  yield* Effect.logWarning("Could not send a queued message", started.failure);
  const error = failureMessage(started.failure, "Could not start the agent. Try sending it again.");
  const failed = yield* convex.mutation(api.promptQueue.markFailed, { threadId, promptId, error });
  if (failed !== "sent") return failed === "gone" ? "withdrawn" : "done";
  yield* convex.mutation(api.threads.recordAgentRunIssue, {
    threadId,
    neverLaunched: true,
    issue: { runId: `prompt-queue-${nanoid()}`, message: error, occurredAt: yield* Clock.currentTimeMillis },
  });
  return "done";
});

export const sendQueuedPrompt = Effect.fn("sendQueuedPrompt")(function* (send: PromptQueueSend) {
  while ((yield* sendNextPrompt(send)) === "withdrawn") {
    yield* Effect.logInfo("A queued message was withdrawn while it was being sent");
  }
}, (effect, send) => effect.pipe(asOwner(send)));
