import { api } from "@kael/backend/convex/_generated/api";
import { agentModelKey, selectAgentReasoningEffort, type AgentModelOption } from "@kael/backend/convex/lib/agentModels";
import { DEFAULT_PROJECT_SETTINGS, storedModelSelection, type ProjectSettings } from "@kael/backend/convex/lib/projectSettings";
import type { AgentHarness } from "@kael/shared/agent-harnesses";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { BloodScreen } from "#/blood/blood-screen";
import { AgentModelPicker } from "#/components/agent-model-picker";
import { AgentReasoningPicker } from "#/components/agent-reasoning-picker";
import { ENVIRONMENT_DESCRIPTION, SandboxEnvironmentView } from "#/components/thread/sandbox-environment-view";
import { useModelProviders } from "#/lib/model-providers";

export function SettingsProject({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const { isAuthenticated } = useConvexAuth();
  const project = useQuery(api.projects.get, { projectId });
  const { modelOptions } = useModelProviders(isAuthenticated);
  const updateSettings = useMutation(api.projects.updateAgentSettings);
  const [edited, setEdited] = useState<ProjectSettings>();
  const [saving, setSaving] = useState(false);

  const draft = edited ?? project?.agentSettings ?? DEFAULT_PROJECT_SETTINGS;
  const { model, subAgentsEnabled } = draft;
  const chosen = storedModelSelection(model);
  const chosenKey = chosen ? agentModelKey(chosen) : "";
  const option = modelOptions.find((candidate) => candidate.key === chosenKey);
  const efforts = chosen ? option?.reasoningEfforts ?? [] : [];
  const choose = (selected: AgentModelOption, harness: AgentHarness | undefined) => setEdited({
    ...draft,
    model: {
      provider: selected.provider,
      modelId: selected.modelId,
      reasoningEffort: selectAgentReasoningEffort(selected, chosen?.reasoningEffort),
      harness,
    },
  });
  const save = async (settings: ProjectSettings | null) => {
    setSaving(true);
    try {
      await updateSettings({ projectId, settings });
      setEdited(undefined);
    } finally {
      setSaving(false);
    }
  };

  const found = project ? "here" : project === null ? "missing" : "loading";
  const repo = project?.repoFullName ?? "";
  const hasDefaults = Boolean(project?.agentSettings);
  const isEdited = Boolean(edited);
  const modelId = model?.modelId ?? "";
  const available = !model || Boolean(option);
  const hasReasoning = efforts.length > 0;
  const facts = useMemo(() => ({
    environment: ENVIRONMENT_DESCRIPTION,
    project: { found, repo, hasDefaults },
    draft: { edited: isEdited, saving, subagents: subAgentsEnabled, model: modelId, available, hasReasoning },
  }), [available, found, hasDefaults, hasReasoning, isEdited, modelId, repo, saving, subAgentsEnabled]);

  const asks = {
    back: onBack,
    subagents: (state: string) => setEdited({ ...draft, subAgentsEnabled: state === "on" }),
    appDefault: () => setEdited({ ...draft, model: undefined }),
    save: () => save(draft),
    reset: () => save(null),
  };

  const parts = {
    model: (
      <AgentModelPicker
        models={modelOptions}
        value={chosenKey}
        disabled={saving || modelOptions.length === 0}
        triggerClassName="rounded-md border border-border/80 text-[13px] font-medium"
        onValueChange={(key) => {
          const selected = modelOptions.find((candidate) => candidate.key === key);
          if (selected) choose(selected, chosen?.harness);
        }}
        harness={chosen ? { value: chosen.harness, onValueChange: (harness, selected) => choose(selected, harness) } : undefined}
      />
    ),
    reasoning: chosen ? (
      <AgentReasoningPicker
        efforts={efforts}
        value={selectAgentReasoningEffort(option, chosen.reasoningEffort)}
        disabled={saving}
        onValueChange={(reasoningEffort) => setEdited({ ...draft, model: { ...chosen, reasoningEffort } })}
      />
    ) : null,
    environment: <SandboxEnvironmentView projectId={projectId} header={null} />,
  };

  return <BloodScreen name="settings.project" facts={facts} asks={asks} parts={parts} />;
}
