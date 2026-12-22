import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./lib/rateLimits", () => import("./lib/rateLimits.test-helper"));

import { DEFAULT_PROJECT_SETTINGS, type ProjectSettings } from "./lib/projectSettings";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { updateAgentSettings } from "./projects";
import { create, setAgentModelSelection } from "./threads";

const update = handlerOf(updateAgentSettings);
const createThread = handlerOf(create);
const setModel = handlerOf(setAgentModelSelection);

const settings: ProjectSettings = {
  model: { provider: "openai", modelId: "gpt-5.6-sol", reasoningEffort: "max" },
  subAgentsEnabled: false,
};

function context(agentSettings?: ProjectSettings, options: { signedInAs?: string } = {}) {
  const { db, rows } = fakeDb({
    projects: [{
      projectId: "project-1", authorId: "owner",
      repoName: "app", currentBranch: "main", sandboxWorkDir: "/workspace/app", agentSettings,
    }],
  });
  const ctx = {
    db,
    auth: { getUserIdentity: async () => ({ subject: options.signedInAs ?? "owner" }) },
  };
  return { ctx, project: () => rows("projects")[0]!, threads: () => rows("threads") };
}

describe("project agent settings", () => {
  it("copies project defaults into new threads and preserves existing threads after settings change", async () => {
    const { ctx, threads } = context(settings);
    await createThread(ctx, { projectId: "project-1" });
    expect(threads()[0]).toMatchObject({
      agentProvider: "openai", agentModel: "gpt-5.6-sol", agentReasoningEffort: "max",
      worktreeStatus: "pending", agentSettings: settings,
    });
    await update(ctx, { projectId: "project-1", settings: DEFAULT_PROJECT_SETTINGS });
    await createThread(ctx, { projectId: "project-1" });
    expect(threads()[0]?.agentSettings).toEqual(settings);
    expect(threads()[1]).toMatchObject({ worktreeStatus: "pending", agentSettings: DEFAULT_PROJECT_SETTINGS });
  });

  it("uses explicit thread overrides without carrying reasoning from a different project model", async () => {
    const { ctx, threads } = context(settings);
    await createThread(ctx, {
      projectId: "project-1", agentProvider: "anthropic", agentModel: "opus-5-5",
    });
    expect(threads()[0]).toMatchObject({ agentProvider: "anthropic", agentModel: "opus-5-5" });
    expect(threads()[0]?.agentReasoningEffort).toBeUndefined();
  });

  it("starts threads on the project's agent, and keeps the one a thread chose when its model changes", async () => {
    const { ctx, threads } = context({ ...settings, model: { provider: "openai", modelId: "gpt-5.6-sol", harness: "codex" } });
    await createThread(ctx, { projectId: "project-1" });
    await createThread(ctx, { projectId: "project-1", agentProvider: "openai", agentModel: "gpt-5.6-sol", agentHarness: "kael" });
    await createThread(ctx, { projectId: "project-1", agentProvider: "anthropic", agentModel: "opus-5-5" });
    expect(threads().map((thread) => thread.agentHarness)).toEqual(["codex", "kael", undefined]);
    const threadId = threads()[0]!.threadId;
    await setModel(ctx, { threadId, provider: "anthropic", model: "opus-5-5" });
    expect(threads()[0]?.agentHarness).toBe("codex");
    await setModel(ctx, { threadId, provider: "anthropic", model: "opus-5-5", harness: "claude-code" });
    expect(threads()[0]?.agentHarness).toBe("claude-code");
  });

  it("only lets the project owner save defaults", async () => {
    const { ctx, project } = context(undefined, { signedInAs: "someone-else" });
    await expect(update(ctx, { projectId: "project-1", settings })).rejects.toThrow("UNAUTHORIZED");
    expect(project().agentSettings).toBeUndefined();
  });
});

describe("per-turn model selection", () => {
  it("keeps a thread's reasoning only while its model stays the same", async () => {
    const { ctx, threads } = context(settings);
    const threadId = await createThread(ctx, { projectId: "project-1" });
    expect(threads()[0]).toMatchObject({ agentProvider: "openai", agentModel: "gpt-5.6-sol", agentReasoningEffort: "max" });

    await setModel(ctx, { threadId, provider: "openai", model: "gpt-5.6-sol" });
    expect(threads()[0]?.agentReasoningEffort).toBe("max");

    await setModel(ctx, { threadId, provider: "anthropic", model: "opus-5-5" });
    expect(threads()[0]).toMatchObject({ agentProvider: "anthropic", agentModel: "opus-5-5" });
    expect(threads()[0]?.agentReasoningEffort).toBeUndefined();
  });
});
