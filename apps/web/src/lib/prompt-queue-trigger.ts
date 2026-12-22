import type { PromptQueueWake } from "@kael/backend/convex/lib/promptQueue";
import { tasks } from "@trigger.dev/sdk";

import { PROMPT_QUEUE_TASK_ID } from "#/lib/trigger-agent-contract";
import type { promptQueueTask } from "#/trigger/prompt-queue";

const RETRY_DELAY = "30s";

export type PromptQueueSend = PromptQueueWake & { readonly retry?: number };

export async function triggerPromptQueue(send: PromptQueueSend) {
  return await tasks.trigger<typeof promptQueueTask>(PROMPT_QUEUE_TASK_ID, send, {
    concurrencyKey: send.threadId,
    ...(send.retry ? { delay: RETRY_DELAY } : {}),
  });
}
