import { idempotencyKeys, tasks } from "@trigger.dev/sdk";

import { WAIT_TASK_ID } from "#/lib/trigger-agent-contract";
import type { waitTask } from "#/trigger/waits";

const RETRY_DELAY = "2m";
const TIMER_SLACK_MS = 2_000;

export interface WaitOwner {
  readonly threadId: string;
  readonly authorId: string;
  readonly organizationId?: string;
}

export interface WaitWake extends WaitOwner {
  readonly watch?: string;
  readonly retry?: number;
}

export const triggerWaitWake = (wake: WaitOwner & { readonly retry?: number }) =>
  tasks.trigger<typeof waitTask>(WAIT_TASK_ID, wake, wake.retry ? { delay: RETRY_DELAY } : {});

export const triggerTimerWait = (owner: WaitOwner, dueAt: number) =>
  tasks.trigger<typeof waitTask>(WAIT_TASK_ID, owner, { delay: new Date(dueAt + TIMER_SLACK_MS) });

export const triggerProcessWait = async (owner: WaitOwner, waitId: string) =>
  tasks.trigger<typeof waitTask>(WAIT_TASK_ID, { ...owner, watch: waitId }, {
    idempotencyKey: await idempotencyKeys.create(["process-wait", waitId], { scope: "global" }),
  });
