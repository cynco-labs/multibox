import {
  AGENT_PROVIDERS,
  isAgentProvider,
  isReasoningEffort,
  type AgentProvider,
  type ModelProvider,
  type ReasoningEffort,
} from "./projectSettings";

export const PROVIDER_LABELS: Record<AgentProvider, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  xai: "xAI",
  openrouter: "OpenRouter",
  amp: "Amp",
};

export const PROVIDER_KEYS: Record<AgentProvider, { readonly url: string; readonly prefix?: string }> = {
  anthropic: { url: "https://platform.claude.com/settings/keys", prefix: "sk-ant-" },
  openai: { url: "https://platform.openai.com/api-keys", prefix: "sk-" },
  google: { url: "https://aistudio.google.com/apikey" },
  xai: { url: "https://console.x.ai/", prefix: "xai-" },
  openrouter: { url: "https://openrouter.ai/settings/keys", prefix: "sk-or-" },
  amp: { url: "https://ampcode.com/settings/security#access-token", prefix: "sgamp_" },
};

type BoatListedProvider = "anthropic" | "openai";
type ModelsDevProvider = Exclude<ModelProvider, BoatListedProvider>;

const CATALOG_SOURCES: Record<BoatListedProvider, { key: string; credential: string; idPrefix: string }> = {
  anthropic: { key: "claude-code", credential: "anthropic-api-key", idPrefix: "claude-" },
  openai: { key: "codex", credential: "openai-api-key", idPrefix: "" },
};

export type CatalogModel = {
  chatgpt?: boolean;
  id: string;
  label: string;
  reasoningEfforts: readonly ReasoningEffort[];
  defaultReasoningEffort?: ReasoningEffort;
};

const GPT_6_1_TERRA: CatalogModel = {
  id: "gpt-6.1-terra",
  label: "GPT-6.1 Terra",
  reasoningEfforts: ["none", "low", "medium", "high", "xhigh", "max"],
  defaultReasoningEffort: "medium",
};

export type ProviderModels = {
  defaultModel?: string;
  utilityModel?: string;
  models: readonly CatalogModel[];
};

export type ModelCatalog = Record<AgentProvider, ProviderModels>;

export type AgentModelSelection = {
  provider: AgentProvider;
  modelId: string;
};

export type AgentModelOption = AgentModelSelection & CatalogModel & {
  key: string;
  isDefault: boolean;
};

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : undefined;

function parseModel(value: unknown, source: (typeof CATALOG_SOURCES)[BoatListedProvider]): { listedAs: string; model: CatalogModel } | undefined {
  const entry = record(value);
  const listedAs = text(entry?.id);
  const id = text(entry?.sdkId) ?? listedAs;
  const credentials = Array.isArray(entry?.credentialIds) ? entry.credentialIds : [];
  if (!listedAs || !id?.startsWith(source.idPrefix) || !credentials.includes(source.credential)) return undefined;
  const effort = record(entry?.reasoningEffort);
  const supported = Array.isArray(effort?.supported) ? effort.supported.filter(isReasoningEffort) : [];
  return {
    listedAs,
    model: {
      id,
      label: text(entry?.label) ?? id,
      reasoningEfforts: supported,
      ...(isReasoningEffort(effort?.default) && supported.includes(effort.default) ? { defaultReasoningEffort: effort.default } : {}),
    },
  };
}

function withTerra(openai: ProviderModels): ProviderModels {
  const { models } = openai;
  if (models.length === 0 || models.some((model) => model.id === GPT_6_1_TERRA.id)) return openai;
  const sol = models.findIndex((model) => model.id === "gpt-6.1-sol");
  const at = sol < 0 ? models.length : sol;
  return { ...openai, models: [...models.slice(0, at), GPT_6_1_TERRA, ...models.slice(at)] };
}

function parseBoatListed(value: unknown): Pick<ModelCatalog, BoatListedProvider> {
  const providers = record(value);
  const parse = (provider: BoatListedProvider): ProviderModels => {
    const source = CATALOG_SOURCES[provider];
    const entry = record(providers?.[source.key]);
    const listed = (Array.isArray(entry?.models) ? entry.models : []).flatMap((model) => parseModel(model, source) ?? []);
    const models = listed.map(({ model }) => model).filter((model, index, all) => all.findIndex((other) => other.id === model.id) === index);
    const idOf = (listedAs: unknown) => listed.find((candidate) => candidate.listedAs === listedAs)?.model.id;
    return { defaultModel: idOf(entry?.default) ?? models[0]?.id, utilityModel: idOf(entry?.utility), models };
  };
  return { anthropic: parse("anthropic"), openai: withTerra(parse("openai")) };
}

const PREFERRED: Record<ModelsDevProvider, { readonly agent: string; readonly utility: string }> = {
  google: { agent: "gemini-4-neon", utility: "gemini-3.5-flash-lite" },
  xai: { agent: "grok-4.7", utility: "grok-4.3" },
  openrouter: { agent: "anthropic/claude-sonnet-5.6", utility: "google/gemini-3.5-flash-lite" },
};
const AMP_MODES: ProviderModels = {
  defaultModel: "medium",
  models: [
    { id: "low", label: "Amp Low", reasoningEfforts: [] },
    { id: "medium", label: "Amp Medium", reasoningEfforts: [] },
    { id: "high", label: "Amp High", reasoningEfforts: [] },
    { id: "ultra", label: "Amp Ultra", reasoningEfforts: [] },
  ],
};
const LISTED_FOR_MS = 400 * 24 * 60 * 60_000;
const DUPLICATE_LISTING = /^~|:|-latest$/;

function parseModelsDevListed(provider: ModelsDevProvider, value: unknown, now: number): ProviderModels {
  const listed = Object.values(record(record(value)?.models) ?? {}).flatMap((candidate) => {
    const entry = record(candidate);
    const id = text(entry?.id);
    const released = text(entry?.release_date) ?? "";
    const output = record(entry?.modalities)?.output;
    const writesOnlyText = Array.isArray(output) && output.length === 1 && output[0] === "text";
    if (!entry || !id || entry.tool_call !== true || entry.status !== undefined || !writesOnlyText) return [];
    if (DUPLICATE_LISTING.test(id) || !(Date.parse(released) > now - LISTED_FOR_MS)) return [];
    const efforts = (Array.isArray(entry.reasoning_options) ? entry.reasoning_options : []).flatMap((option) => {
      const values = record(option)?.values;
      return Array.isArray(values) ? values.filter(isReasoningEffort) : [];
    });
    const defaultReasoningEffort = (["medium", "high"] as const).find((effort) => efforts.includes(effort));
    const model: CatalogModel = {
      id,
      label: text(entry.name) ?? id,
      reasoningEfforts: efforts,
      ...(defaultReasoningEffort ? { defaultReasoningEffort } : {}),
    };
    return [{ released, model }];
  });
  const models = listed.sort((left, right) => right.released.localeCompare(left.released)).map(({ model }) => model);
  const preferred = (id: string) => models.find((model) => model.id === id)?.id ?? models[0]?.id;
  return { defaultModel: preferred(PREFERRED[provider].agent), utilityModel: preferred(PREFERRED[provider].utility), models };
}

export function parseModelCatalog(boat: unknown, modelsDev?: unknown, now = 0): ModelCatalog {
  const listed = record(modelsDev);
  return {
    ...parseBoatListed(boat),
    google: parseModelsDevListed("google", listed?.google, now),
    xai: parseModelsDevListed("xai", listed?.xai, now),
    openrouter: parseModelsDevListed("openrouter", listed?.openrouter, now),
    amp: AMP_MODES,
  };
}

const NO_MODELS: ProviderModels = { models: [] };
export const EMPTY_CATALOG: ModelCatalog = {
  anthropic: NO_MODELS,
  openai: NO_MODELS,
  google: NO_MODELS,
  xai: NO_MODELS,
  openrouter: NO_MODELS,
  amp: AMP_MODES,
};

export function catalogModel(catalog: Partial<ModelCatalog> | undefined, provider: AgentProvider, modelId: string | undefined) {
  const models = catalog?.[provider];
  return models?.models.find((model) => model.id === (modelId ?? models.defaultModel));
}

export function agentModelKey(selection: AgentModelSelection) {
  return `${selection.provider}:${selection.modelId}`;
}

export function getAgentModelOptions(catalog: ModelCatalog | undefined, providers: readonly AgentProvider[] = AGENT_PROVIDERS) {
  if (!catalog) return [];
  return AGENT_PROVIDERS.filter((provider) => providers.includes(provider)).flatMap((provider) =>
    (catalog[provider] ?? NO_MODELS).models.map((model): AgentModelOption => ({
      ...model,
      provider,
      modelId: model.id,
      key: agentModelKey({ provider, modelId: model.id }),
      isDefault: model.id === catalog[provider].defaultModel,
    })));
}

export function selectAgentModel(
  options: readonly AgentModelOption[],
  requested?: Partial<AgentModelSelection>,
): AgentModelOption | undefined {
  const ofProvider = (provider: AgentProvider | undefined) => options.filter((option) => option.provider === provider);
  const preferred = (candidates: readonly AgentModelOption[]) =>
    candidates.find((option) => option.isDefault) ?? candidates[0];
  return options.find((option) => option.provider === requested?.provider && option.modelId === requested.modelId)
    ?? preferred(ofProvider(requested?.provider))
    ?? preferred(options);
}

export function selectAgentReasoningEffort(
  option: Pick<AgentModelOption, "reasoningEfforts" | "defaultReasoningEffort"> | undefined,
  requested: string | undefined,
): ReasoningEffort | undefined {
  if (!option) return isReasoningEffort(requested) ? requested : undefined;
  if (isReasoningEffort(requested) && option.reasoningEfforts.includes(requested)) return requested;
  return option.defaultReasoningEffort;
}

export function formatAgentModelLabel(option: Pick<AgentModelOption, "label" | "provider"> | undefined) {
  return option ? option.label : "No model";
}

export function formatReasoningEffort(value: ReasoningEffort) {
  return value === "xhigh" ? "Extra high" : value.charAt(0).toUpperCase() + value.slice(1);
}

export { isAgentProvider };
