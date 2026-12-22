import { task } from "@trigger.dev/sdk";

import { sendQueuedPrompt } from "#/lib/prompt-queue-server";
import type { PromptQueueSend } from "#/lib/prompt-queue-trigger";
import { ServerRuntime } from "#/lib/server-runtime";
import { PROMPT_QUEUE_TASK_ID } from "#/lib/trigger-agent-contract";

export const promptQueueTask = task<typeof PROMPT_QUEUE_TASK_ID, PromptQueueSend, { ok: true }>({
  id: PROMPT_QUEUE_TASK_ID,
  machine: "small-1x",
  maxDuration: 600,
  retry: { maxAttempts: 3, minTimeoutInMs: 2_000, maxTimeoutInMs: 30_000, factor: 3 },
  run: async (payload, { signal }) => {
    await ServerRuntime.runPromise(sendQueuedPrompt(payload), { signal });
    return { ok: true };
  },
});
