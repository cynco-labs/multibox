import { selectAgentHarness } from "@kael/shared/agent-harnesses";

import type { Doc } from "../_generated/dataModel";
import { storedAgentHarness, storedAgentProvider } from "./projectSettings";

type HarnessThread = Pick<Doc<"threads">, "pilot" | "parentThreadId" | "subagent" | "agentProvider" | "agentHarness">;

export function needsKaelHarness(thread: Pick<HarnessThread, "pilot" | "parentThreadId" | "subagent">) {
  return Boolean(thread.pilot || thread.parentThreadId || thread.subagent?.placement === "shared");
}

export const runsKaelHarness = (thread: HarnessThread) => needsKaelHarness(thread)
  || selectAgentHarness(storedAgentProvider(thread.agentProvider), storedAgentHarness(thread.agentHarness)) === "kael";
