// @vitest-environment jsdom

import { getAgentModelOptions, parseModelCatalog, selectAgentReasoningEffort } from "@kael/backend/convex/lib/agentModels";
import type { ReasoningEffort } from "@kael/backend/convex/lib/projectSettings";
import type { AgentHarness } from "@kael/shared/agent-harnesses";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { AgentModelPicker } from "./agent-model-picker";

vi.mock("#/lib/favorite-models", () => ({
  useFavoriteModels: () => ({ favoriteKeys: [], toggleFavorite: vi.fn() }),
}));

const models = getAgentModelOptions(parseModelCatalog({
  codex: {
    default: "gpt-a",
    models: [
      { id: "gpt-a", label: "GPT A", credentialIds: ["openai-api-key"], reasoningEffort: { supported: ["low", "medium", "high"], default: "medium" } },
      { id: "gpt-b", label: "GPT B", credentialIds: ["openai-api-key"], reasoningEffort: { supported: ["low", "medium", "high", "xhigh"], default: "high" } },
    ],
  },
}));

const selections: { model: string; reasoning: ReasoningEffort | undefined }[] = [];

function Harness() {
  const [modelKey, setModelKey] = useState(models[0]!.key);
  const [reasoningChoice, setReasoningChoice] = useState<ReasoningEffort>();
  const model = models.find((option) => option.key === modelKey);
  const reasoning = selectAgentReasoningEffort(model, reasoningChoice);
  selections.push({ model: modelKey, reasoning });
  return (
    <AgentModelPicker
      models={models}
      value={modelKey}
      onValueChange={setModelKey}
      reasoning={{ efforts: model?.reasoningEfforts ?? [], value: reasoning, onValueChange: setReasoningChoice }}
    />
  );
}

vi.stubGlobal("ResizeObserver", class {
  observe() {}
  unobserve() {}
  disconnect() {}
});
Element.prototype.scrollIntoView = () => {};

function openPicker() {
  fireEvent.click(screen.getByRole("button", { name: /Choose model/ }));
}

afterEach(() => {
  cleanup();
  selections.length = 0;
});

describe("AgentModelPicker", () => {
  it("offers the agents that run the model's provider and names one that is not Kael", async () => {
    const chosen: unknown[] = [];
    function WithAgent() {
      const [modelKey, setModelKey] = useState(models[0]!.key);
      const [harness, setHarness] = useState<AgentHarness>();
      return (
        <AgentModelPicker models={models} value={modelKey} onValueChange={setModelKey}
          harness={{ value: harness, onValueChange: (value, model) => { chosen.push([value, model.key]); setHarness(value); } }} />
      );
    }
    render(<WithAgent />);
    openPicker();
    expect((await screen.findAllByRole("radio")).map((option) => option.textContent)).toEqual(["Kael", "Codex", "OpenCode"]);
    expect(screen.getByRole("radio", { name: "Kael" }).getAttribute("aria-checked")).toBe("true");

    await act(async () => fireEvent.keyDown(screen.getByRole("option", { name: /GPT A/ }), { key: "ArrowDown" }));
    await act(async () => fireEvent.click(screen.getByRole("radio", { name: "Codex" })));
    expect(chosen).toEqual([["codex", models[1]!.key]]);
    expect(screen.getByRole("button", { name: /currently GPT B, run by Codex/ })).toBeTruthy();
  });

  it("stays open after choosing a model so its reasoning can be set", async () => {
    render(<Harness />);
    openPicker();

    await act(async () => fireEvent.click(await screen.findByRole("option", { name: /GPT B/ })));
    expect(selections.at(-1)).toEqual({ model: models[1]!.key, reasoning: "medium" });
    expect(screen.getByRole("region", { name: "GPT B details" })).toBeTruthy();

    await act(async () => fireEvent.click(screen.getByRole("radio", { name: "Extra high" })));
    expect(selections.at(-1)).toEqual({ model: models[1]!.key, reasoning: "xhigh" });
    expect(screen.getByRole("radio", { name: "Extra high" }).getAttribute("aria-checked")).toBe("true");
  });

  it("shows a model's reasoning before it is chosen and chooses it with the level picked", async () => {
    render(<Harness />);
    openPicker();

    await act(async () => fireEvent.keyDown(await screen.findByRole("option", { name: /GPT A/ }), { key: "ArrowDown" }));
    expect(screen.getByRole("region", { name: "GPT B details" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Medium" }).getAttribute("aria-checked")).toBe("true");
    expect(selections.at(-1)).toEqual({ model: models[0]!.key, reasoning: "medium" });

    await act(async () => fireEvent.click(screen.getByRole("radio", { name: "Low" })));
    expect(selections.at(-1)).toEqual({ model: models[1]!.key, reasoning: "low" });
    expect(screen.getByRole("button", { name: /currently GPT B with Low reasoning/ })).toBeTruthy();
  });
});
