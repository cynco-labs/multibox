import { describe, expect, it } from "vite-plus/test";

import { needsKaelHarness, resolveThreadModelRequest } from "./thread-agent-settings";

describe("per-turn model selection", () => {
  const thread = { agentProvider: "anthropic", agentModel: "claude-opus-5-5", agentReasoningEffort: "max" } as const;

  it("keeps explicit overrides and drops incompatible inherited reasoning", () => {
    expect(resolveThreadModelRequest(thread, { provider: "openai", model: "gpt-5.6-terra" })).toEqual({ provider: "openai", model: "gpt-5.6-terra", reasoningEffort: undefined, harness: undefined });
    expect(resolveThreadModelRequest(thread, { reasoningEffort: "low" }).reasoningEffort).toBe("low");
  });

  it("drops a saved choice that names a provider Kael does not have", () => {
    expect(resolveThreadModelRequest({ agentProvider: "claude-code", agentModel: "sonnet" }, {}))
      .toMatchObject({ provider: undefined, model: undefined });
  });

  it("runs the thread's saved agent unless the message names another", () => {
    const saved = { ...thread, agentHarness: "claude-code" };
    expect(resolveThreadModelRequest(saved, {}).harness).toBe("claude-code");
    expect(resolveThreadModelRequest(saved, { harness: "kael" }).harness).toBe("kael");
    expect(resolveThreadModelRequest({ ...thread, agentHarness: "retired" }, {}).harness).toBeUndefined();
  });

  it("keeps Pilots, side threads and subagents that share a machine on Kael, whose tools they need", () => {
    expect(needsKaelHarness({})).toBe(false);
    expect(needsKaelHarness({ parentThreadId: "thread-1" })).toBe(true);
  });
});
