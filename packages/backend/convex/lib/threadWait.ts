import { isWaitDue, type ThreadWait } from "@kael/shared/thread-wait";
import { v, type Infer } from "convex/values";

import type { Doc } from "../_generated/dataModel";

export const threadWaitValidator = v.object({
  waitId: v.string(),
  note: v.string(),
  startedAt: v.number(),
  dueAt: v.number(),
  process: v.optional(v.object({
    name: v.string(),
    sandboxId: v.string(),
    ended: v.optional(v.object({ at: v.number(), exitCode: v.optional(v.number()) })),
  })),
});

export const threadWaitingValidator = v.object({
  waits: v.array(threadWaitValidator),
  wakeAt: v.number(),
  organizationId: v.optional(v.string()),
});

export type ThreadWaiting = Infer<typeof threadWaitingValidator>;

export function withWaits(waiting: Pick<ThreadWaiting, "organizationId"> | undefined, waits: ThreadWait[]): ThreadWaiting | undefined {
  if (waits.length === 0) return undefined;
  return {
    ...(waiting?.organizationId ? { organizationId: waiting.organizationId } : {}),
    waits,
    wakeAt: Math.min(...waits.map((wait) => wait.process?.ended?.at ?? wait.dueAt)),
  };
}

export function withoutWaits(waiting: ThreadWaiting | undefined, waitIds: ReadonlyArray<string>) {
  return waiting && withWaits(waiting, waiting.waits.filter(({ waitId }) => !waitIds.includes(waitId)));
}

export function dueWaits(thread: Pick<Doc<"threads">, "waiting">, now: number) {
  return thread.waiting?.waits.filter((wait) => isWaitDue(wait, now)) ?? [];
}
