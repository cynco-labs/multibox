import type { Doc } from "@kael/backend/convex/_generated/dataModel";
import { storedAgentHarness, storedAgentProvider, storedReasoningEffort } from "@kael/backend/convex/lib/projectSettings";

import type { AgentChatClientInput } from "./trigger-agent-contract";

export { needsKaelHarness } from "@kael/backend/convex/lib/threadHarness";

export function resolveThreadModelRequest(
  thread: Pick<Doc<"threads">, "agentProvider" | "agentModel" | "agentReasoningEffort" | "agentHarness">,
  requested: AgentChatClientInput,
) {
  const savedProvider = storedAgentProvider(thread.agentProvider);
  const changedModel = (requested.provider !== undefined && requested.provider !== savedProvider)
    || (requested.model !== undefined && requested.model !== thread.agentModel);
  return {
    provider: requested.provider ?? savedProvider,
    model: requested.model ?? (changedModel || !savedProvider ? undefined : thread.agentModel),
    reasoningEffort: requested.reasoningEffort ?? (changedModel ? undefined : storedReasoningEffort(thread.agentReasoningEffort)),
    harness: requested.harness ?? storedAgentHarness(thread.agentHarness),
  };
}
