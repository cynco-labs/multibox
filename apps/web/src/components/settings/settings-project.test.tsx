// @vitest-environment jsdom

import { readFileSync } from "node:fs";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { SettingsProject } from "./settings-project";

const page = vi.hoisted(() => ({
  client: undefined as unknown,
  project: undefined as unknown,
  update: vi.fn<(args: Record<string, unknown>) => Promise<unknown>>(),
}));

vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useConvex: () => page.client,
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: () => page.project,
  useMutation: () => page.update,
}));
vi.mock("#/lib/model-providers", () => {
  const modelOptions = [
    { key: "openai:gpt", provider: "openai", modelId: "gpt", id: "gpt", label: "GPT", reasoningEfforts: ["low", "high"], defaultReasoningEffort: "low", isDefault: true },
    { key: "anthropic:claude", provider: "anthropic", modelId: "claude", id: "claude", label: "Claude", reasoningEfforts: [], isDefault: true },
  ];
  return { useModelProviders: () => ({ modelOptions }) };
});
vi.mock("#/components/thread/sandbox-environment-view", () => ({
  ENVIRONMENT_DESCRIPTION: "About variables",
  SandboxEnvironmentView: ({ projectId }: { projectId: string }) => <p>Variables of {projectId}</p>,
}));
vi.mock("#/components/agent-model-picker", () => ({
  AgentModelPicker: ({ value, disabled, onValueChange }: { value: string; disabled: boolean; onValueChange: (key: string) => void }) => (
    <button type="button" disabled={disabled} onClick={() => onValueChange("openai:gpt")}>{`Model ${value}`}</button>
  ),
}));
vi.mock("#/components/agent-reasoning-picker", () => ({
  AgentReasoningPicker: ({ value, onValueChange }: { value: string; onValueChange: (effort: "high") => void }) => (
    <button type="button" onClick={() => onValueChange("high")}>{`Reasoning ${value}`}</button>
  ),
}));
vi.mock("#/blood/module", async (original) => {
  const actual = await original<typeof import("#/blood/module")>();
  return {
    ...actual,
    bloodModule: async () => new actual.BloodModule((await WebAssembly.instantiate(readFileSync("src/blood/app.wasm"))).instance.exports),
  };
});

const back = vi.fn();
let client: ConvexReactClient;

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}

function open(project: unknown) {
  page.project = project;
  return render(<SettingsProject projectId="p1" onBack={back} />);
}

beforeEach(() => {
  page.update.mockResolvedValue(null);
  client = new ConvexReactClient("https://kael-test.convex.cloud", { expectAuth: true });
  page.client = client;
  vi.spyOn(client, "watchQuery").mockImplementation((...[query]) => ({
    localQueryResult: () => (getFunctionName(query) === "agentMetrics:scorecards" ? { builder: { role: "builder", models: [] } } : undefined),
    onUpdate: () => () => undefined,
    journal: () => undefined,
  }));
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  await client.close();
});

it("saves the model, reasoning and subagents that were chosen", async () => {
  open({ repoFullName: "ada/engine" });
  await screen.findByText("Variables of p1");
  expect(button("Reset defaults").disabled).toBe(true);
  fireEvent.click(button("Model"));
  fireEvent.click(await screen.findByRole("button", { name: "Reasoning low" }));
  fireEvent.click(screen.getByRole("switch", { name: "Subagents" }));
  await screen.findByRole("button", { name: "Reasoning high" });
  fireEvent.click(button("Save settings"));
  await screen.findByText("Saved");
  expect(page.update).toHaveBeenCalledExactlyOnceWith({
    projectId: "p1",
    settings: { subAgentsEnabled: false, model: { provider: "openai", modelId: "gpt", reasoningEffort: "high", harness: undefined } },
  });
  fireEvent.click(screen.getByRole("switch", { name: "Subagents" }));
  await waitFor(() => expect(screen.queryByText("Saved")).toBeNull());
});

it("keeps what was chosen when a save fails", async () => {
  open({ repoFullName: "ada/engine", agentSettings: { subAgentsEnabled: true, model: { provider: "openai", modelId: "gpt" } } });
  await screen.findByRole("button", { name: "Model openai:gpt" });
  page.update.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(button("Use app default"));
  await screen.findByRole("button", { name: "Model" });
  fireEvent.click(button("Save settings"));
  expect((await screen.findByRole("alert")).textContent).toBe("offline");
  expect(button("Model").disabled).toBe(false);
  expect(screen.queryByText("Saved")).toBeNull();
});

it("resets to the app's defaults", async () => {
  open({ repoFullName: "ada/engine", agentSettings: { subAgentsEnabled: false } });
  await screen.findByText("Variables of p1");
  fireEvent.click(button("Reset defaults"));
  await screen.findByText("Saved");
  expect(page.update).toHaveBeenCalledExactlyOnceWith({ projectId: "p1", settings: null });
});

it("says when the project's model cannot be used", async () => {
  open({ repoFullName: "ada/engine", agentSettings: { subAgentsEnabled: true, model: { provider: "openai", modelId: "gone" } } });
  expect((await screen.findByRole("status")).textContent).toMatch(/^gone is unavailable\./);
  expect(screen.queryByRole("button", { name: /^Reasoning/ })).toBeNull();
});

it("leads back to all projects, also from one that is gone", async () => {
  open(null);
  await screen.findByText("Project not found.");
  fireEvent.click(button("All projects"));
  expect(back).toHaveBeenCalledOnce();
});
