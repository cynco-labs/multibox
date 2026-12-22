import type { AgentProvider } from "@kael/backend/convex/lib/projectSettings";

export interface ModelTraits {
  readonly bindsThinkingToHistory: boolean;
  readonly retriesDeclinedTurns: boolean;
  readonly editsWithPatches: boolean;
}

const BINDS_THINKING_TO_HISTORY = /^claude-(?:(?:fable|mythos)-5-[1-9]|(?:opus|sonnet|haiku)-5-5)/;
const RETRIES_DECLINED_TURNS = /^claude-(?:fable-5(?:-[12])?|opus-5(?:-5)?|sonnet-5-5)$/;
const EDITS_WITH_PATCHES = /^gpt-(?:5\.[4-9]|[6-9])(?!.*(?:chat|codex))/;

export const withoutSnapshotDate = (modelId: string) => modelId.replace(/-\d{8}$/, "");

export function modelTraits(provider: AgentProvider, modelId: string): ModelTraits {
  if (provider === "anthropic") {
    const id = withoutSnapshotDate(modelId);
    return {
      bindsThinkingToHistory: BINDS_THINKING_TO_HISTORY.test(id),
      retriesDeclinedTurns: RETRIES_DECLINED_TURNS.test(id),
      editsWithPatches: false,
    };
  }
  return { bindsThinkingToHistory: false, retriesDeclinedTurns: false, editsWithPatches: provider === "openai" && EDITS_WITH_PATCHES.test(modelId) };
}
