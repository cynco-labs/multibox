import "@tanstack/react-start/server-only";

import { gzipSync } from "node:zlib";

import { anthropicModelCapabilities, createAnthropic, type AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI, type OpenAILanguageModelResponsesOptions } from "@ai-sdk/openai";
import { createXai } from "@ai-sdk/xai";
import type { HarnessModel } from "@kael/agent";
import { catalogModel } from "@kael/backend/convex/lib/agentModels";
import type { AgentProvider, ReasoningEffort } from "@kael/backend/convex/lib/projectSettings";
import { createCodexFetch, DEFAULT_CODEX_BASE_URL } from "@opencoredev/loginwithchatgpt-core";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { wrapLanguageModel } from "ai";
import { Effect, Option } from "effect";

import { CHATGPT_RESOURCE, chatGPTModels, chatGPTSession, codexConfig, handleChatGPTLimit } from "#/lib/chatgpt-server";
import type { WorkOSClient } from "#/lib/workos-client";
import { modelCatalog } from "#/lib/harness-catalog-server";
import { activeChatGPT, providersWithKeys, readHarnessKeys, requireHarnessKey, updateChatGPT, type ChatGPTSession } from "#/lib/harness-keys-server";
import { modelListing, type ModelPrice } from "#/lib/model-price-server";
import { modelTraits, withoutSnapshotDate } from "#/lib/model-traits";

export interface ModelSelection {
  readonly provider: AgentProvider;
  readonly model: string;
  readonly reasoningEffort?: ReasoningEffort | undefined;
  readonly chatGPTSessionId?: string | undefined;
  readonly cacheKey?: string | undefined;
}

export interface ResolvedModel {
  readonly model: HarnessModel;
  readonly price: ModelPrice | undefined;
}

type ModelUse = "agent" | "utility";

function anthropicOptions(modelId: string, requested: ReasoningEffort | undefined) {
  const effort = requested === "none" ? "low" : requested;
  const known = anthropicModelCapabilities(withoutSnapshotDate(modelId))?.endpoints.messages.capabilities;
  const adaptive = known ? known.reasoning.adaptive : true;
  const traits = modelTraits("anthropic", modelId);
  return {
    cacheControl: { type: "ephemeral" },
    ...(adaptive
      ? {
          thinking: {
            type: "adaptive",
            display: "summarized",
            ...(traits.bindsThinkingToHistory ? { blockBinding: { prefixMismatchBehavior: "drop_block" } } : {}),
          },
        }
      : {}),
    ...(adaptive && effort ? { effort } : {}),
    ...(traits.retriesDeclinedTurns ? { fallbacks: "default" } : {}),
  } as const satisfies AnthropicLanguageModelOptions;
}

const ANTHROPIC_GZIP_MIN_BYTES = 4_096;
const ANTHROPIC_GZIP_LEVEL = 6;

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return mediaType === "application/json" || (mediaType.startsWith("application/") && mediaType.endsWith("+json"));
}

export function createAnthropicGzipFetch(
  baseFetch: FetchLike = (input, init) => fetch(input, init),
): FetchLike {
  let gzipRejected = false;
  return async (input, init) => {
    if (gzipRejected) return baseFetch(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const body = init?.body;
    if (method !== "POST" || (typeof body !== "string" && !(body instanceof Uint8Array))) {
      return baseFetch(input, init);
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (headers.has("content-encoding") || !isJsonContentType(headers.get("content-type"))) {
      return baseFetch(input, init);
    }
    const byteLength = typeof body === "string" ? Buffer.byteLength(body, "utf8") : body.byteLength;
    if (byteLength < ANTHROPIC_GZIP_MIN_BYTES) {
      return baseFetch(input, init);
    }
    const compressed = gzipSync(body, { level: ANTHROPIC_GZIP_LEVEL });
    if (compressed.byteLength >= byteLength) return baseFetch(input, init);
    headers.set("content-encoding", "gzip");
    headers.delete("content-length");
    const response = await baseFetch(input, { ...init, headers, body: compressed });
    if (response.status === 400) {
      const reason = await response.clone().text().catch(() => "");
      if (!/content[ -]encoding|gzip|invalid json|malformed json/i.test(reason)) return response;
    } else if (response.status !== 415) return response;
    await response.body?.cancel().catch(() => {});
    const plain = await baseFetch(input, init);
    if (plain.ok) gzipRejected = true;
    return plain;
  };
}

interface AIGateway {
  readonly url: string;
  readonly headers: Record<string, string>;
}

function aiGateway(userId: string | undefined): AIGateway | undefined {
  const url = process.env.AI_GATEWAY_URL?.trim().replace(/\/+$/, "");
  if (!url) return undefined;
  const token = process.env.AI_GATEWAY_TOKEN?.trim();
  return {
    url,
    headers: {
      "cf-aig-skip-cache": "true",
      "cf-aig-max-attempts": "1",
      "cf-aig-collect-log-payload": "false",
      ...(token ? { "cf-aig-authorization": `Bearer ${token}` } : {}),
      ...(userId ? { "cf-aig-metadata": JSON.stringify({ user: userId }) } : {}),
    },
  };
}

function anthropicModel(selection: ModelSelection, apiKey: string, use: ModelUse, userId: string | undefined): HarnessModel {
  const gateway = aiGateway(userId);
  const compress = !gateway && process.env.MULTIBOX_ANTHROPIC_GZIP === "true";
  const model = createAnthropic({
    apiKey,
    ...(gateway ? { baseURL: `${gateway.url}/anthropic/v1`, headers: gateway.headers } : {}),
    ...(compress ? { fetch: createAnthropicGzipFetch() } : {}),
  })(selection.model);
  const effort = selection.reasoningEffort;
  if (use === "utility") {
    return { model, ...(effort ? { reasoning: effort } : {}), providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } };
  }
  const options = anthropicOptions(selection.model, effort);
  return {
    model,
    family: "claude",
    ...(effort && !("effort" in options) ? { reasoning: effort } : {}),
    providerOptions: { anthropic: options },
    instructionOptions: { anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } } },
    historyOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
  };
}

function openaiModel(selection: ModelSelection, apiKey: string, use: ModelUse, userId: string | undefined): HarnessModel {
  const gateway = aiGateway(userId);
  const provider = createOpenAI({ apiKey, ...(gateway ? { baseURL: `${gateway.url}/openai`, headers: gateway.headers } : {}) });
  const model = provider(selection.model);
  const reasoning = selection.reasoningEffort ? { reasoning: selection.reasoningEffort } : {};
  if (use === "utility") return { model, ...reasoning, providerOptions: { openai: { store: false } } };
  const options = {
    store: false,
    ...(selection.cacheKey ? { promptCacheKey: selection.cacheKey } : {}),
  } satisfies OpenAILanguageModelResponsesOptions;
  return {
    model,
    family: "gpt",
    ...reasoning,
    providerOptions: { openai: options },
    ...(modelTraits("openai", selection.model).editsWithPatches
      ? { patchTool: (apply) => provider.tools.applyPatch({ execute: ({ operation }) => apply(operation) }) }
      : {}),
  };
}

function googleModel(selection: ModelSelection, apiKey: string, userId: string | undefined): HarnessModel {
  const gateway = aiGateway(userId);
  const provider = createGoogle({
    apiKey,
    ...(gateway ? { baseURL: `${gateway.url}/google-ai-studio/v1beta`, headers: gateway.headers } : {}),
  });
  return { model: provider(selection.model), ...(selection.reasoningEffort ? { reasoning: selection.reasoningEffort } : {}) };
}

function xaiModel(selection: ModelSelection, apiKey: string, userId: string | undefined): HarnessModel {
  const gateway = aiGateway(userId);
  const provider = createXai({ apiKey, ...(gateway ? { baseURL: `${gateway.url}/grok/v1`, headers: gateway.headers } : {}) });
  return {
    model: provider.responses(selection.model),
    ...(selection.reasoningEffort ? { reasoning: selection.reasoningEffort } : {}),
    providerOptions: { xai: { store: false } },
  };
}

function openRouterModel(selection: ModelSelection, apiKey: string, userId: string | undefined): HarnessModel {
  const gateway = aiGateway(userId);
  const provider = createOpenRouter({
    apiKey,
    ...(gateway ? { baseURL: `${gateway.url}/openrouter/v1`, headers: gateway.headers } : {}),
  });
  const effort = selection.reasoningEffort;
  return {
    model: provider.chat(selection.model, {
      ...(effort ? { extraBody: { reasoning: { effort } } } : {}),
      ...(selection.model.startsWith("anthropic/") ? { cache_control: { type: "ephemeral" } } : {}),
    }),
  };
}

export function providerModel(selection: ModelSelection, apiKey: string, use: ModelUse = "agent", userId?: string): HarnessModel {
  switch (selection.provider) {
    case "anthropic": return anthropicModel(selection, apiKey, use, userId);
    case "openai": return openaiModel(selection, apiKey, use, userId);
    case "google": return googleModel(selection, apiKey, userId);
    case "xai": return xaiModel(selection, apiKey, userId);
    case "openrouter": return openRouterModel(selection, apiKey, userId);
  }
}

const planModel = Effect.fnUntraced(function* (userId: string, session: ChatGPTSession, selection: ModelSelection) {
  const run = Effect.runPromiseWith(yield* Effect.context<WorkOSClient>());
  const { id: sessionId, codexAccountId } = session;
  const accessToken = async () => (await run(chatGPTSession(userId, sessionId))).accessToken;
  const provider = createOpenAI(codexAccountId ? {
    baseURL: DEFAULT_CODEX_BASE_URL,
    apiKey: "login-with-chatgpt",
    fetch: createCodexFetch({
      config: codexConfig(120_000),
      getAuth: async () => ({ accountId: codexAccountId, accessToken: await accessToken() }),
    }),
  } : {
    baseURL: CHATGPT_RESOURCE,
    apiKey: accessToken,
    fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
  });
  const namespace = { name: "multibox", description: "Kael coding tools" };
  const model = wrapLanguageModel({
    model: provider.responses(selection.model),
    middleware: {
      specificationVersion: "v4",
      wrapStream: handleChatGPTLimit(
        () => run(updateChatGPT(userId, (session) => Effect.succeed(
          session?.id === sessionId ? { ...session, limitReached: true } : session,
        )).pipe(Effect.ignore)),
      ),
      transformParams: async ({ params }) => ({
        ...params,
        prompt: params.prompt.map((message) => message.role === "assistant" ? {
          ...message,
          content: message.content.map((part) => part.type === "tool-call"
            ? { ...part, providerOptions: { openai: { namespace: namespace.name } } }
            : part),
        } : message),
        tools: params.tools?.map((tool) => tool.type === "function"
          ? { ...tool, providerOptions: { openai: { namespace } } }
          : tool),
      }),
    },
  });
  return {
    model,
    family: "gpt",
    reasoning: selection.reasoningEffort,
    providerOptions: { openai: {
      store: false, systemMessageMode: "developer",
      ...(selection.cacheKey ? { promptCacheKey: selection.cacheKey } : {}),
    } },
  } satisfies HarnessModel;
});

export const userModel = Effect.fn("userModel")(function* (userId: string, selection: ModelSelection) {
  const [model, listing] = yield* Effect.all([
    selection.chatGPTSessionId
      ? Effect.flatMap(chatGPTSession(userId, selection.chatGPTSessionId), (session) => planModel(userId, session, selection))
      : Effect.map(
          Effect.flatMap(readHarnessKeys(userId), (keys) => requireHarnessKey(keys, selection.provider)),
          (key) => providerModel(selection, key, "agent", userId),
        ),
    modelListing(selection.provider, selection.model),
  ], { concurrency: "unbounded" });
  return {
    model: { ...model, inputLimit: listing.inputLimit },
    price: selection.chatGPTSessionId ? undefined : listing.price,
  } satisfies ResolvedModel;
});

export const utilityModel = Effect.fn("utilityModel")(function* (userId: string, preferred: AgentProvider | undefined) {
  const keys = yield* readHarnessKeys(userId);
  const available = providersWithKeys(keys);
  const provider = preferred && available.includes(preferred) ? preferred : available[0];
  if (!provider) return Option.none<HarnessModel>();
  const plan = provider === "openai" ? activeChatGPT(keys) : undefined;
  if (plan) {
    const { defaultModel } = yield* chatGPTModels(userId, plan.id);
    return Option.some<HarnessModel>(yield* planModel(userId, plan, { provider, model: defaultModel }));
  }
  const catalog = yield* modelCatalog;
  const model = catalogModel(catalog, provider, catalog[provider].utilityModel);
  const key = keys[provider];
  return model && key ? Option.some(providerModel({ provider, model: model.id }, key, "utility", userId)) : Option.none<HarnessModel>();
});
