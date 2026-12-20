import { v, type Infer } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { RunOutcome } from "./autopilot";
import { dbWrite } from "./functions";

export const RUN_OUTCOME_WINDOW_MS = 60 * 60 * 1000;
export const RUN_OUTCOME_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const RUN_OUTCOME_PRUNE_BATCH = 500;

export const runOutcomeSummaryValidator = v.object({
  succeeded: v.number(),
  failed: v.number(),
  cancelled: v.number(),
  failedThreads: v.number(),
});

export type RunOutcomeSummary = Infer<typeof runOutcomeSummaryValidator>;

export const recordRunOutcome = (threadId: string, outcome: RunOutcome, at: number) =>
  dbWrite((db) => db.insert("runOutcomes", { outcome, threadId, at }));

export function summarizeRunOutcomes(rows: ReadonlyArray<Pick<Doc<"runOutcomes">, "outcome" | "threadId">>): RunOutcomeSummary {
  const counts = { succeeded: 0, failed: 0, cancelled: 0 };
  const failedThreads = new Set<string>();
  for (const { outcome, threadId } of rows) {
    counts[outcome] += 1;
    if (outcome === "failed") failedThreads.add(threadId);
  }
  return { ...counts, failedThreads: failedThreads.size };
}
