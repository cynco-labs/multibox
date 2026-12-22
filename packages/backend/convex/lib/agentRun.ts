import { activeRun, isThreadBusy, queuedRun } from "@kael/shared/thread-run";
import { v, type Infer } from "convex/values";
import { Clock, Effect } from "effect";

import type { Doc } from "../_generated/dataModel";
import { raiseAlert } from "./alerts";
import { findOwnedThread } from "./auth";
import type { RunOutcome } from "./autopilot";
import { boundedError } from "./errors";
import { dbWrite } from "./functions";
import { sendablePrompt } from "./promptQueue";
import { recordRunOutcome } from "./runOutcomes";
import { machineOwnerId, subagentDescendants, type SubagentState } from "./subagent";
import { otherAutopilots } from "./threadPullRequests";

export const messageRoleValidator = v.union(v.literal("system"), v.literal("user"), v.literal("assistant"));

export const runIssueValidator = v.object({
  runId: v.string(),
  stepName: v.optional(v.string()),
  attempt: v.optional(v.number()),
  retryCount: v.optional(v.number()),
  message: v.string(),
  errorStack: v.optional(v.string()),
  occurredAt: v.number(),
});

export type RunIssue = Infer<typeof runIssueValidator>;

export const threadRunValidator = v.union(
  v.object({ status: v.literal("queued"), assistantMessageId: v.string(), expiresAt: v.number() }),
  v.object({
    status: v.literal("running"),
    runId: v.string(),
    assistantMessageId: v.string(),
    startedAt: v.optional(v.number()),
    stopped: v.optional(v.boolean()),
  }),
);

export const lastRunValidator = v.object({ runId: v.string(), issue: v.optional(runIssueValidator) });

export const MAX_RUN_RECOVERIES = 3;

export function boundedRunIssue(issue: RunIssue): RunIssue {
  return {
    ...issue,
    message: boundedError(issue.message),
    errorStack: issue.errorStack ? boundedError(issue.errorStack, 8_000) : undefined,
  };
}

export const machineThread = Effect.fnUntraced(function* (thread: Doc<"threads">) {
  const ownerId = machineOwnerId(thread);
  if (!ownerId) return thread;
  return (yield* findOwnedThread(ownerId, thread.authorId)) ?? thread;
});

export const markThreadSandboxStarted = Effect.fnUntraced(function* (sourceThread: Doc<"threads">, now: number) {
  const thread = yield* machineThread(sourceThread);
  if (thread.sandboxId && !thread.sandboxDeletionClaim) {
    yield* dbWrite((db) => db.patch(thread._id, { sandboxRuntimeStatus: "started", sandboxLastActiveAt: now }));
  }
});

export const endRun = Effect.fnUntraced(function* (
  thread: Doc<"threads">,
  finished: { runId?: string; issue?: RunIssue; assistantMessageId?: string; outcome: RunOutcome },
  patch: Partial<Doc<"threads">> = {},
) {
  const now = yield* Clock.currentTimeMillis;
  const { lastRun } = thread;
  const { runId } = finished;
  const queued = queuedRun(thread);
  const running = activeRun(thread);
  const ended = !thread.parentThreadId && Boolean(running);
  const settled = Boolean(running) || Boolean(runId && runId !== lastRun?.runId);
  const reported = finished.issue?.runId ?? runId;
  if (running || (reported && reported !== lastRun?.runId)) {
    yield* recordRunOutcome(thread.threadId, running?.stopped ? "cancelled" : finished.outcome, now);
  }
  const state = settled && thread.subagent?.startedAt ? thread.subagent : undefined;
  const subagent: SubagentState | undefined = !state ? undefined
    : running?.stopped ? { ...state, rest: "idle" }
    : { ...state, rest: "done", ...((yield* descendantsOutstanding(thread, now)) ? {} : { reportAt: now }) };
  const nextLastRun = runId ? { runId, issue: finished.issue ?? lastRun?.issue } : lastRun;
  const continues = ended && Boolean(yield* sendablePrompt({ threadId: thread.threadId, lastRun: nextLastRun }));
  const asked = running !== undefined && thread.inputRequest?.assistantMessageId === running.assistantMessageId;
  const waiting = thread.waiting !== undefined && !running?.stopped;
  yield* dbWrite((db) => db.patch(thread._id, {
    run: queued?.assistantMessageId === finished.assistantMessageId ? undefined : queued,
    ...(runId ? { lastRun: nextLastRun } : {}),
    ...(ended && !continues ? { unreadAt: now } : {}),
    ...(asked && running?.stopped ? { inputRequest: undefined } : {}),
    ...(thread.pilotThreadId && settled && !running?.stopped ? { crewReportAt: now } : {}),
    ...(subagent ? { subagent } : {}),
    gitStatusInvalidatedAt: now,
    gitStatusInvalidationReason: "agent_changes",
    updatedAt: now,
    ...patch,
  }));
  const machine = yield* machineThread(thread);
  if (machine !== thread) {
    yield* dbWrite((db) => db.patch(machine._id, { gitStatusInvalidatedAt: now, gitStatusInvalidationReason: "agent_changes" }));
  }
  const alert = running?.stopped || thread.pilotThreadId ? undefined
    : finished.issue ? (lastRun?.issue?.runId === finished.issue.runId ? undefined : "failed")
    : asked && !continues ? "needs_you"
    : ended && !continues && !waiting && finished.outcome === "succeeded" && !(yield* automaticTurn(thread, running?.assistantMessageId)) ? "finished"
    : undefined;
  if (alert) yield* raiseAlert(thread, alert);
});

const automaticTurn = Effect.fnUntraced(function* (thread: Doc<"threads">, assistantMessageId: string | undefined) {
  if ((thread.pilot?.automaticTurns ?? 0) > 0) return true;
  if (assistantMessageId === undefined) return false;
  return [thread.autopilot, ...yield* otherAutopilots(thread)]
    .some((autopilot) => autopilot?.automaticAssistantMessageId === assistantMessageId);
});

const descendantsOutstanding = Effect.fnUntraced(function* (thread: Doc<"threads">, now: number) {
  const descendants = yield* subagentDescendants(thread);
  return descendants.some((descendant) => isThreadBusy(descendant, now) || descendant.subagent?.reportAt !== undefined);
});
