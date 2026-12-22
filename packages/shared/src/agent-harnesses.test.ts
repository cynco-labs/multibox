import { describe, expect, it } from "vite-plus/test";

import { harnessesFor, isAgentHarness, selectAgentHarness } from "./agent-harnesses";

describe("agent harnesses", () => {
  it("offers each provider's own command-line agent next to Kael and OpenCode", () => {
    expect(harnessesFor("anthropic")).toEqual(["kael", "claude-code", "opencode"]);
    expect(harnessesFor("openai")).toEqual(["kael", "codex", "opencode"]);
    expect(harnessesFor("xai")).toEqual(["kael", "grok", "opencode"]);
    expect(harnessesFor("amp")).toEqual(["amp"]);
    expect(harnessesFor("unknown")).toEqual(["kael"]);
    expect(harnessesFor(undefined)).toEqual(["kael"]);
  });

  it("falls back to Kael when the harness cannot run the provider's models", () => {
    expect(selectAgentHarness("anthropic", "claude-code")).toBe("claude-code");
    expect(selectAgentHarness("openai", "claude-code")).toBe("kael");
    expect(selectAgentHarness("google", undefined)).toBe("kael");
    expect(selectAgentHarness("google", "nope")).toBe("kael");
    expect(selectAgentHarness("amp", "claude-code")).toBe("amp");
    expect(selectAgentHarness("anthropic", "amp")).toBe("kael");
    expect(isAgentHarness("codex")).toBe(true);
    expect(isAgentHarness("toString")).toBe(false);
  });
});
