import { describe, expect, it } from "vite-plus/test";

import { modelTraits } from "./model-traits";

describe("modelTraits", () => {
  it.each([
    ["claude-fable-5", false, true],
    ["claude-fable-5-1", true, true],
    ["claude-fable-5-2", true, true],
    ["claude-fable-5-3", true, false],
    ["claude-mythos-5-1", true, false],
    ["claude-opus-5", false, true],
    ["claude-opus-5-5", true, true],
    ["claude-opus-5-5-20261201", true, true],
    ["claude-sonnet-5", false, false],
    ["claude-sonnet-5-5", true, true],
    ["claude-haiku-5-5", true, false],
    ["claude-haiku-4-5-20251001", false, false],
  ])("knows how %s treats thinking and declined turns", (id, bindsThinkingToHistory, retriesDeclinedTurns) => {
    expect(modelTraits("anthropic", id)).toEqual({ bindsThinkingToHistory, retriesDeclinedTurns, editsWithPatches: false });
  });

  it.each([
    ["gpt-5.3", false],
    ["gpt-5.4", true],
    ["gpt-5.6", true],
    ["gpt-6.1-terra", true],
    ["gpt-6.2-sol", true],
    ["gpt-5.4-codex", false],
    ["gpt-5.5-chat-latest", false],
    ["gpt-4.1", false],
    ["o4-mini", false],
  ])("knows whether %s edits files with apply_patch", (id, editsWithPatches) => {
    expect(modelTraits("openai", id)).toEqual({ bindsThinkingToHistory: false, retriesDeclinedTurns: false, editsWithPatches });
  });
});
