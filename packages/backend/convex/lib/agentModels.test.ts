import { describe, expect, it } from "vite-plus/test";

import { catalogModel, getAgentModelOptions, parseModelCatalog } from "./agentModels";

const catalog = parseModelCatalog({
  "claude-code": {
    default: "sonnet",
    utility: "haiku",
    models: [
      { id: "opus-5-5", sdkId: "claude-opus-5-5", label: "Opus 5.5", credentialIds: ["claude-subscription", "anthropic-api-key"], reasoningEffort: { supported: ["low", "high", "max"], default: "high" } },
      { id: "sonnet", sdkId: "claude-sonnet-5", label: "Sonnet", credentialIds: ["anthropic-api-key"], reasoningEffort: { supported: ["low", "high"], default: "high" } },
      { id: "claude-haiku-5-5", label: "Haiku 5.5", credentialIds: ["anthropic-api-key"] },
      { id: "haiku", sdkId: "claude-haiku-4-5-20251001", label: "Haiku", credentialIds: ["anthropic-api-key"] },
      { id: "opusplan", sdkId: "opusplan", label: "Opus plans, Sonnet executes", credentialIds: ["anthropic-api-key"] },
      { id: "us.anthropic.claude-opus-5", label: "Opus 5 (Bedrock)", credentialIds: ["claude-bedrock"] },
    ],
  },
  codex: {
    default: "gpt-5.6-terra",
    models: [
      { id: "gpt-5.6-terra", label: "GPT-5.6 Terra", credentialIds: ["chatgpt-subscription", "openai-api-key"], reasoningEffort: { supported: ["none", "low", "ultra"], default: "none" } },
      { id: "deepseek-flash", label: "DeepSeek", credentialIds: ["deepseek-api-key"] },
    ],
  },
  pi: { models: [{ id: "x", credentialIds: ["anthropic-api-key"] }] },
});

describe("model catalog", () => {
  it("keeps only models an Anthropic or OpenAI API key can call, under the name each API knows them by", () => {
    expect(catalog.anthropic.models.map((model) => model.id)).toEqual([
      "claude-opus-5-5", "claude-sonnet-5", "claude-haiku-5-5", "claude-haiku-4-5-20251001",
    ]);
    expect(catalog.openai.models.map((model) => model.id)).toEqual(["gpt-5.6-terra", "gpt-6.1-terra"]);
    expect(catalog.openai.models[0]?.reasoningEfforts).toEqual(["none", "low"]);
    expect(catalog.anthropic).toMatchObject({ defaultModel: "claude-sonnet-5", utilityModel: "claude-haiku-4-5-20251001" });
  });

  it("lists GPT-6.1 Terra beside its siblings until the list carries it itself", () => {
    const entry = (id: string, label: string) => ({ id, label, credentialIds: ["openai-api-key"] });
    const labels = (...models: unknown[]) => parseModelCatalog({ codex: { models } }).openai.models.map((model) => model.label);
    const astra = entry("gpt-6.3-astra", "GPT-6.3 Astra");
    const sol = entry("gpt-6.1-sol", "GPT-6.1 Sol");
    expect(labels(astra, sol)).toEqual(["GPT-6.3 Astra", "GPT-6.1 Terra", "GPT-6.1 Sol"]);
    expect(labels(astra, sol, entry("gpt-6.1-terra", "Listed Terra"))).toEqual(["GPT-6.3 Astra", "GPT-6.1 Sol", "Listed Terra"]);
    expect(labels()).toEqual([]);
  });

  it("finds a provider's chosen model, or its default when none is chosen", () => {
    expect(catalogModel(catalog, "anthropic", "claude-opus-5-5")?.label).toBe("Opus 5.5");
    expect(catalogModel(catalog, "anthropic", undefined)?.id).toBe("claude-sonnet-5");
    expect(catalogModel(catalog, "openai", "retired-model")).toBeUndefined();
    expect(catalogModel(undefined, "openai", undefined)).toBeUndefined();
  });

  it("lists current text models that can call tools from models.dev, newest first, without aliases or variants", () => {
    const listed = (id: string, extra: Record<string, unknown> = {}) => [id, {
      id,
      name: id.toUpperCase(),
      release_date: "2026-11-01",
      tool_call: true,
      modalities: { output: ["text"] },
      reasoning_options: [{ type: "effort", values: ["minimal", "low", "medium", "high"] }],
      ...extra,
    }] as const;
    const now = Date.parse("2026-12-01");
    const parsed = parseModelCatalog({}, {
      google: { models: Object.fromEntries([
        listed("gemini-3.5-flash-lite", { release_date: "2026-07-21" }),
        listed("gemini-4-neon"),
        listed("gemini-newest", { release_date: "2026-11-20", reasoning_options: undefined }),
        listed("gemini-flash-latest"),
        listed("gemini-retired", { status: "deprecated" }),
        listed("gemini-image", { modalities: { output: ["text", "image"] } }),
        listed("gemini-old", { release_date: "2024-01-01" }),
        listed("gemini-no-tools", { tool_call: false }),
      ]) },
      openrouter: { models: Object.fromEntries([listed("~z-ai/glm-latest"), listed("z-ai/glm-5.4:tee"), listed("z-ai/glm-5.4")]) },
    }, now);
    expect(parsed.google).toEqual({
      defaultModel: "gemini-4-neon",
      utilityModel: "gemini-3.5-flash-lite",
      models: [
        { id: "gemini-newest", label: "GEMINI-NEWEST", reasoningEfforts: [] },
        { id: "gemini-4-neon", label: "GEMINI-4-NEON", reasoningEfforts: ["low", "medium", "high"], defaultReasoningEffort: "medium" },
        { id: "gemini-3.5-flash-lite", label: "GEMINI-3.5-FLASH-LITE", reasoningEfforts: ["low", "medium", "high"], defaultReasoningEffort: "medium" },
      ],
    });
    expect(parsed.openrouter.models.map(({ id }) => id)).toEqual(["z-ai/glm-5.4"]);
    expect(parsed.openrouter.defaultModel).toBe("z-ai/glm-5.4");
    expect(parsed.xai).toEqual({ defaultModel: undefined, utilityModel: undefined, models: [] });
    expect(getAgentModelOptions(parsed, ["openrouter"]).map(({ key, isDefault }) => [key, isDefault])).toEqual([["openrouter:z-ai/glm-5.4", true]]);
  });
});
