import { api } from "@kael/backend/convex/_generated/api";
import {
  agentModelKey,
  selectAgentModel,
  selectAgentReasoningEffort,
  type AgentModelOption,
} from "@kael/backend/convex/lib/agentModels";
import { isModelProvider, storedAgentHarness, storedAgentProvider, storedReasoningEffort, type ReasoningEffort } from "@kael/backend/convex/lib/projectSettings";
import { type AgentHarness, selectAgentHarness } from "@kael/shared/agent-harnesses";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useModelProviders } from "#/lib/model-providers";
import type { AgentChatClientInput } from "#/lib/trigger-agent-contract";

export function useThreadModelSelection({
  threadId,
  initialProvider,
  initialModel,
  initialReasoningEffort,
  initialHarness,
  kaelOnly,
}: {
  threadId: string;
  initialProvider?: string;
  initialModel?: string;
  initialReasoningEffort?: string;
  initialHarness?: string;
  kaelOnly: boolean;
}) {
  const savedProvider = storedAgentProvider(initialProvider);
  const { modelOptions: allModels, modelsLoaded } = useModelProviders(true);
  const modelOptions = useMemo(() => kaelOnly ? allModels.filter(({ provider }) => isModelProvider(provider)) : allModels, [allModels, kaelOnly]);
  const [selectedModelChoice, setSelectedModelChoice] = useState<string | undefined>(() =>
    savedProvider && initialModel ? agentModelKey({ provider: savedProvider, modelId: initialModel }) : undefined,
  );
  const setAgentModelSelection = useMutation(api.threads.setAgentModelSelection);
  const selectedModel = useMemo(() => {
    const requested = modelOptions.find((option) => option.key === selectedModelChoice)
      ?? (savedProvider ? { provider: savedProvider, modelId: initialModel } : undefined);
    return selectAgentModel(modelOptions, requested);
  }, [savedProvider, initialModel, modelOptions, selectedModelChoice]);
  const [selectedReasoningEffortChoice, setSelectedReasoningEffortChoice] = useState<ReasoningEffort | undefined>(
    () => storedReasoningEffort(initialReasoningEffort),
  );
  const selectedReasoningEfforts = selectedModel?.reasoningEfforts ?? [];
  const selectedReasoningEffort = selectAgentReasoningEffort(selectedModel, selectedReasoningEffortChoice);

  const [harnessChoice, setHarnessChoice] = useState<AgentHarness | undefined>(() => storedAgentHarness(initialHarness));

  const saveSelection = useCallback((model: AgentModelOption, harness: AgentHarness | undefined) => {
    void setAgentModelSelection({
      threadId,
      provider: model.provider,
      model: model.modelId,
      harness,
    }).catch((selectionError) => {
      console.error("Could not save the thread model selection", selectionError);
    });
  }, [setAgentModelSelection, threadId]);

  const handleModelSelectionChange = useCallback((value: string) => {
    const model = modelOptions.find((option) => option.key === value);
    if (!model) return;

    setSelectedModelChoice(value);
    saveSelection(model, harnessChoice);
  }, [harnessChoice, modelOptions, saveSelection]);

  const handleHarnessChange = useCallback((harness: AgentHarness, model: AgentModelOption) => {
    setHarnessChoice(harness);
    saveSelection(model, harness);
  }, [saveSelection]);

  const clientData = useMemo<AgentChatClientInput>(
    () => ({
      ...(selectedModel ? { provider: selectedModel.provider, model: selectedModel.modelId } : {}),
      ...(selectedReasoningEffort ? { reasoningEffort: selectedReasoningEffort } : {}),
      ...(selectedModel && harnessChoice ? { harness: selectAgentHarness(selectedModel.provider, harnessChoice) } : {}),
    }),
    [harnessChoice, selectedModel, selectedReasoningEffort],
  );

  useEffect(() => {
    if (
      selectedModelChoice &&
      modelsLoaded &&
      !modelOptions.some((option) => option.key === selectedModelChoice)
    ) {
      setSelectedModelChoice(undefined);
    }
  }, [modelsLoaded, modelOptions, selectedModelChoice]);

  return {
    modelOptions,
    selectedModel,
    selectedModelKey: selectedModel ? agentModelKey(selectedModel) : "",
    selectedReasoningEfforts,
    selectedReasoningEffort,
    setSelectedReasoningEffortChoice,
    handleModelSelectionChange,
    harnessChoice,
    handleHarnessChange,
    clientData,
  };
}
