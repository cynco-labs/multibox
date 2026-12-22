import { searchableText } from "@kael/shared/message-text";
import { appendDiffPromptContexts } from "@kael/shared/queued-prompt";
import { activeRun, isThreadBusy } from "@kael/shared/thread-run";
import { v, type Infer } from "convex/values";
import { Clock, Effect } from "effect";

import type { Doc } from "../_generated/dataModel";
import { dbRead, dbWrite } from "./functions";
import { indexMessageText } from "./messageTexts";
import { agentHarnessValidator, agentProviderValidator, reasoningEffortValidator } from "./projectSettings";
import { resetAutomaticTurns } from "./threadPullRequests";

export const MAX_QUEUED_PROMPTS = 20;
export const QUEUE_HANDOFF_MS = 60_000;

const lineSideValidator = v.union(v.literal("additions"), v.literal("deletions"));

export const queuedPromptContentValidator = v.object({
  text: v.string(),
  files: v.array(v.any()),
  contexts: v.array(v.object({
    id: v.string(),
    file: v.string(),
    start: v.number(),
    end: v.number(),
    side: lineSideValidator,
    endSide: lineSideValidator,
    content: v.string(),
  })),
  model: v.optional(v.object({
    provider: v.optional(agentProviderValidator),
    model: v.optional(v.string()),
    reasoningEffort: v.optional(reasoningEffortValidator),
    harness: v.optional(agentHarnessValidator),
  })),
  steer: v.optional(v.boolean()),
});

export const queuedPromptValidator = v.object({
  ...queuedPromptContentValidator.fields,
  promptId: v.string(),
  threadId: v.string(),
  projectId: v.string(),
  authorId: v.string(),
  organizationId: v.optional(v.string()),
  position: v.number(),
  error: v.optional(v.string()),
  createdAt: v.number(),
});

export type QueuedPromptContent = Infer<typeof queuedPromptContentValidator>;

export interface PromptQueueWake {
  readonly threadId: string;
  readonly authorId: string;
  readonly organizationId?: string;
}

export const queuedPromptsOf = (threadId: string) => Effect.map(
  dbRead((db) => db.query("queuedPrompts").withIndex("by_thread_position", (q) => q.eq("threadId", threadId)).collect()),
  (prompts) => prompts.sort((left, right) => left.position - right.position),
);

export const queuedPromptById = (promptId: string) =>
  dbRead((db) => db.query("queuedPrompts").withIndex("by_prompt_id", (q) => q.eq("promptId", promptId)).unique());

const steerable = (thread: Doc<"threads">, assistantMessageId: string) => {
  const run = activeRun(thread);
  return run?.assistantMessageId === assistantMessageId && !run.stopped;
};

export const waitingSteers = Effect.fnUntraced(function* (thread: Doc<"threads">, assistantMessageId: string) {
  if (!steerable(thread, assistantMessageId)) return [];
  return (yield* queuedPromptsOf(thread.threadId)).filter((prompt) => prompt.steer && !prompt.error);
});

export const canClaimSteers = Effect.fnUntraced(function* (thread: Doc<"threads">, assistantMessageId: string, ids: readonly string[]) {
  const waiting = new Set((yield* waitingSteers(thread, assistantMessageId)).map((prompt) => prompt.promptId));
  return ids.every((id) => waiting.has(id));
});

export const takeDeliveredSteers = Effect.fnUntraced(function* (thread: Doc<"threads">, ids: readonly string[]) {
  let taken = 0;
  for (const id of ids) {
    const prompt = yield* queuedPromptById(id);
    if (prompt?.threadId !== thread.threadId) continue;
    const text = appendDiffPromptContexts(prompt.text, prompt.contexts);
    yield* dbWrite((db) => db.delete(prompt._id));
    yield* indexMessageText({ ...prompt, messageId: id }, searchableText([{ type: "text", text }]));
    taken += 1;
  }
  if (taken === 0) return;
  yield* dbWrite((db) => db.patch(thread._id, {
    ...(thread.autopilot ? { autopilot: { ...thread.autopilot, automaticTurns: 0, needsUser: undefined } } : {}),
    ...(thread.pilot ? { pilot: { ...thread.pilot, automaticTurns: 0 } } : {}),
    ...(thread.subagentReportTurns ? { subagentReportTurns: 0 } : {}),
    ...(thread.waitTurns ? { waitTurns: 0 } : {}),
    ...(thread.inputRequest && thread.inputRequest.assistantMessageId !== activeRun(thread)?.assistantMessageId ? { inputRequest: undefined } : {}),
  }));
  yield* resetAutomaticTurns(thread, yield* Clock.currentTimeMillis);
});

export const sendablePrompt = Effect.fnUntraced(function* (thread: Pick<Doc<"threads">, "threadId" | "lastRun">) {
  if (thread.lastRun?.issue) return null;
  return (yield* queuedPromptsOf(thread.threadId)).find((prompt) => !prompt.error) ?? null;
});

export const promptQueueWake = Effect.fnUntraced(function* (thread: Doc<"threads">) {
  if (isThreadBusy(thread, yield* Clock.currentTimeMillis)) return null;
  const next = yield* sendablePrompt(thread);
  return next && {
    threadId: next.threadId,
    authorId: next.authorId,
    ...(next.organizationId ? { organizationId: next.organizationId } : {}),
  } satisfies PromptQueueWake;
});
