import { isThreadBusy } from "@kael/shared/thread-run";
import { v, type Infer } from "convex/values";
import { Clock, Effect } from "effect";

import type { Doc } from "../_generated/dataModel";
import { dbRead } from "./functions";
import { agentHarnessValidator, agentProviderValidator, reasoningEffortValidator } from "./projectSettings";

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
