import { AGENT_HARNESSES, isAgentHarness, type AgentHarness } from "@kael/shared/agent-harnesses";
import { v, type Infer } from "convex/values";

import { workspaceModeValidator } from "./threadWorktree";

export const REASONING_EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"] as const;

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export const reasoningEffortValidator = v.string();

export const requestedReasoningEffortValidator = v.union(...REASONING_EFFORTS.map((effort) => v.literal(effort)));

export const MODEL_PROVIDERS = ["anthropic", "openai", "google", "xai", "openrouter"] as const;

export type ModelProvider = (typeof MODEL_PROVIDERS)[number];

export const AGENT_PROVIDERS = [...MODEL_PROVIDERS, "amp"] as const;

export type AgentProvider = (typeof AGENT_PROVIDERS)[number];

export const agentProviderValidator = v.string();

export const agentHarnessValidator = v.string();

export const requestedAgentHarnessValidator = v.union(...AGENT_HARNESSES.map((harness) => v.literal(harness)));

export const requestedAgentProviderValidator = v.union(...AGENT_PROVIDERS.map((provider) => v.literal(provider)));

export function isAgentProvider(value: unknown): value is AgentProvider {
  return typeof value === "string" && AGENT_PROVIDERS.includes(value as AgentProvider);
}

export function isModelProvider(value: unknown): value is ModelProvider {
  return MODEL_PROVIDERS.some((provider) => provider === value);
}

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === "string" && REASONING_EFFORTS.includes(value as ReasoningEffort);
}

export function storedAgentProvider(value: string | undefined): AgentProvider | undefined {
  return isAgentProvider(value) ? value : undefined;
}

export function storedReasoningEffort(value: string | undefined): ReasoningEffort | undefined {
  return isReasoningEffort(value) ? value : undefined;
}

export function storedAgentHarness(value: string | undefined): AgentHarness | undefined {
  return isAgentHarness(value) ? value : undefined;
}

export const MAX_MODEL_ID_LENGTH = 200;

export function isValidModelId(modelId: string) {
  return modelId.trim().length > 0 && modelId.length <= MAX_MODEL_ID_LENGTH;
}

const agentModelSettingValidator = v.object({
  provider: agentProviderValidator,
  modelId: v.string(),
  reasoningEffort: v.optional(reasoningEffortValidator),
  harness: v.optional(agentHarnessValidator),
});

export const projectSettingsValidator = v.object({
  model: v.optional(agentModelSettingValidator),
  planningModel: v.optional(agentModelSettingValidator),
  autoModel: v.optional(v.boolean()),
  autoPlanningModel: v.optional(v.boolean()),
  workspaceMode: v.optional(workspaceModeValidator),
  computerUseEnabled: v.optional(v.boolean()),
  subAgentsEnabled: v.boolean(),
  demoEnabled: v.optional(v.boolean()),
});

export type ProjectSettings = Infer<typeof projectSettingsValidator>;

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = {
  subAgentsEnabled: true,
};

export function storedModelSelection(model: ProjectSettings["model"]) {
  const provider = storedAgentProvider(model?.provider);
  return model && provider
    ? {
        provider,
        modelId: model.modelId,
        reasoningEffort: storedReasoningEffort(model.reasoningEffort),
        harness: storedAgentHarness(model.harness),
      }
    : undefined;
}
