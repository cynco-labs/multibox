import "@tanstack/react-start/server-only";

import { api } from "@kael/backend/convex/_generated/api";
import type { ModelProvider } from "@kael/backend/convex/lib/projectSettings";
import { activeRun } from "@kael/shared/thread-run";
import { createCodexFetch, DEFAULT_CODEX_BASE_URL } from "@opencoredev/loginwithchatgpt-core";
import { fetchQuery } from "convex/nextjs";
import { Effect, Option, Redacted, Schema } from "effect";

import { aiGateway } from "#/lib/agent-model-server";
import { CHATGPT_RESOURCE, ChatGPTError, chatGPTSession, codexConfig, isChatGPTLimit, pauseChatGPT } from "#/lib/chatgpt-server";
import { CHATGPT_LIMIT_MESSAGE } from "#/lib/chatgpt-usage";
import { ProviderKeyMissing, readHarnessKeys, requireHarnessKey } from "#/lib/harness-keys-server";
import { MODEL_PROXY_PATH, type ModelGrant, verifyModelGrant } from "#/lib/model-proxy-grant";
import { ServerRuntime } from "#/lib/server-runtime";
import { signServerToken } from "#/lib/server-token";
import { optionalEnv } from "#/lib/workos-client";

export class ProxyRefused extends Schema.TaggedError<ProxyRefused>()("ProxyRefused", {
  status: Schema.Int,
  message: Schema.String,
}) {}

interface ProviderRoute {
  readonly url: string;
  readonly gatewayPath: string;
  readonly paths: RegExp;
  readonly auth: (key: string) => Record<string, string>;
}

const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

const ROUTES: Record<ModelProvider, ProviderRoute> = {
  anthropic: {
    url: "https://api.anthropic.com/v1",
    gatewayPath: "/anthropic/v1",
    paths: /^(messages(\/count_tokens)?|models(\/[\w.-]+)?)$/,
    auth: (key) => ({ "x-api-key": key }),
  },
  openai: {
    url: "https://api.openai.com/v1",
    gatewayPath: "/openai",
    paths: /^(responses(\/compact)?|chat\/completions|models)$/,
    auth: bearer,
  },
  google: {
    url: "https://generativelanguage.googleapis.com/v1beta",
    gatewayPath: "/google-ai-studio/v1beta",
    paths: /^models(\/[\w.-]+((:|%3A)(generateContent|streamGenerateContent|countTokens))?)?$/,
    auth: (key) => ({ "x-goog-api-key": key }),
  },
  xai: {
    url: "https://api.x.ai/v1",
    gatewayPath: "/grok/v1",
    paths: /^(responses|chat\/completions|models|language-models)$/,
    auth: bearer,
  },
  openrouter: {
    url: "https://openrouter.ai/api/v1",
    gatewayPath: "/openrouter/v1",
    paths: /^(responses|chat\/completions|models)$/,
    auth: bearer,
  },
};

const isProvider = (value: string): value is ModelProvider => Object.hasOwn(ROUTES, value);

const DROPPED_REQUEST_HEADERS = /^(host|cookie|authorization|x-api-key|x-goog-api-key|connection|content-length|transfer-encoding|accept-encoding|expect|forwarded|via|cdn-loop|true-client-ip|x-real-ip|cf-.*|x-forwarded-.*)$/;
const DROPPED_RESPONSE_HEADERS = ["set-cookie", "content-encoding", "content-length", "transfer-encoding", "connection", "alt-svc"];

function requestHeaders(headers: Headers) {
  const kept = new Headers();
  headers.forEach((value, name) => {
    if (!DROPPED_REQUEST_HEADERS.test(name)) kept.set(name, value);
  });
  return kept;
}

function requestToken(headers: Headers) {
  return headers.get("x-api-key") ?? headers.get("x-goog-api-key") ?? headers.get("authorization")?.replace(/^Bearer\s+/i, "");
}

interface UpstreamRequest {
  readonly path: string;
  readonly search: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string | undefined;
  readonly signal: AbortSignal;
}

type SendUpstream = (request: UpstreamRequest) => Promise<Response>;

const upstreamFetch = (url: string, headers: Record<string, string>): SendUpstream => (request) => {
  for (const [name, value] of Object.entries(headers)) request.headers.set(name, value);
  return fetch(`${url}/${request.path}${request.search}`, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    signal: request.signal,
    redirect: "manual",
  });
};

const codexUpstream = (accountId: string, accessToken: string): SendUpstream => {
  const send = createCodexFetch({
    config: { ...codexConfig(), fetch: (url, init) => fetch(url, { ...init, redirect: "manual" }) },
    getAuth: () => ({ accountId, accessToken }),
  });
  return ({ path, search, ...init }) => send(`${DEFAULT_CODEX_BASE_URL}/${path}${search}`, init);
};

const pausingAtLimit = (send: SendUpstream, pause: () => Promise<void>): SendUpstream => async (request) => {
  const response = await send(request);
  if (response.ok) return response;
  const body = await response.text();
  if (!isChatGPTLimit(parseJson(body))) return new Response(body, response);
  await pause();
  throw new ProxyRefused({ status: 403, message: CHATGPT_LIMIT_MESSAGE });
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const requireActiveTurn = Effect.fnUntraced(function* (grant: ModelGrant) {
  const url = yield* optionalEnv("VITE_CONVEX_URL");
  if (Option.isNone(url)) return yield* new ProxyRefused({ status: 503, message: "Missing VITE_CONVEX_URL in your web environment" });
  const token = Redacted.value(yield* signServerToken(grant.sub, grant.org_id));
  const thread = yield* Effect.tryPromise({
    try: () => fetchQuery(api.threads.get, { threadId: grant.thread }, { url: url.value, token }),
    catch: () => new ProxyRefused({ status: 503, message: "Kael could not check this turn. Try again in a moment." }),
  });
  const run = activeRun(thread);
  if (run?.assistantMessageId !== grant.message || run.stopped) {
    return yield* new ProxyRefused({ status: 403, message: "This turn has ended, so its access to the model has ended too." });
  }
});

const openUpstream = Effect.fnUntraced(function* (grant: ModelGrant) {
  yield* requireActiveTurn(grant);
  if (grant.chatgpt) {
    const session = yield* chatGPTSession(grant.sub, grant.chatgpt);
    const send = session.codexAccountId
      ? codexUpstream(session.codexAccountId, session.accessToken)
      : upstreamFetch(CHATGPT_RESOURCE, bearer(session.accessToken));
    return pausingAtLimit(send, () => ServerRuntime.runPromise(pauseChatGPT(grant.sub, session.id)));
  }
  const key = yield* Effect.flatMap(readHarnessKeys(grant.sub), (keys) => requireHarnessKey(keys, grant.provider));
  const { url, gatewayPath, auth } = ROUTES[grant.provider];
  const gateway = aiGateway(grant.sub);
  return gateway
    ? upstreamFetch(`${gateway.url}${gatewayPath}`, { ...gateway.headers, ...auth(key) })
    : upstreamFetch(url, auth(key));
});

const UPSTREAM_TTL_MS = 30_000;

interface OpenGrant {
  readonly provider: ModelProvider;
  readonly send: SendUpstream;
  readonly expiresAt: number;
}

const openGrants = new Map<string, OpenGrant>();

const describeRefusal = (error: unknown) => {
  if (error instanceof ProxyRefused) return error;
  if (error instanceof ChatGPTError || error instanceof ProviderKeyMissing) return new ProxyRefused({ status: 403, message: error.message });
  return undefined;
};

const openGrant = Effect.fn("modelProxy.openGrant")(function* (token: string) {
  const grant = yield* verifyModelGrant(token).pipe(
    Effect.mapError(() => new ProxyRefused({ status: 401, message: "Kael did not recognize this model token." })),
  );
  return { provider: grant.provider, send: yield* openUpstream(grant) };
});

async function grantFor(token: string): Promise<OpenGrant> {
  const now = Date.now();
  const known = openGrants.get(token);
  if (known && known.expiresAt > now) return known;
  for (const [name, { expiresAt }] of openGrants) if (expiresAt <= now) openGrants.delete(name);
  const opened = { ...await ServerRuntime.runPromise(openGrant(token)), expiresAt: Date.now() + UPSTREAM_TTL_MS };
  openGrants.set(token, opened);
  return opened;
}

const refusal = ({ status, message }: ProxyRefused) =>
  Response.json({ type: "error", error: { type: status === 401 ? "authentication_error" : status === 403 ? "permission_error" : "api_error", message } }, { status });

function modelRoute(request: Request) {
  const { pathname, search } = new URL(request.url);
  const [provider = "", version = "", ...rest] = pathname.slice(MODEL_PROXY_PATH.length + 1).split("/");
  const path = rest.join("/");
  if (!isProvider(provider) || !/^v1(beta)?$/.test(version) || !ROUTES[provider].paths.test(path)) return undefined;
  const reads = /^(language-)?models(\/[\w.-]+)?$/.test(path);
  if (request.method !== (reads ? "GET" : "POST")) return undefined;
  const query = new URLSearchParams(search);
  query.delete("key");
  return { provider, path, search: query.size > 0 ? `?${query}` : "" };
}

export async function proxyModelRequest(request: Request): Promise<Response> {
  const route = modelRoute(request);
  if (!route) return refusal(new ProxyRefused({ status: 404, message: "Kael does not pass this request on to a model provider." }));
  const token = requestToken(request.headers);
  if (!token) return refusal(new ProxyRefused({ status: 401, message: "Kael did not recognize this model token." }));
  try {
    const grant = await grantFor(token);
    if (grant.provider !== route.provider) {
      return refusal(new ProxyRefused({ status: 403, message: "This turn runs on another model provider." }));
    }
    const response = await grant.send({
      path: route.path,
      search: route.search,
      method: request.method,
      headers: requestHeaders(request.headers),
      body: request.method === "POST" ? await request.text() : undefined,
      signal: request.signal,
    });
    const headers = new Headers(response.headers);
    for (const name of DROPPED_RESPONSE_HEADERS) headers.delete(name);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  } catch (cause) {
    const refused = describeRefusal(cause);
    if (refused) {
      openGrants.delete(token);
      return refusal(refused);
    }
    console.error(JSON.stringify({ modelProxy: "failed", provider: route.provider, error: cause instanceof Error ? cause.message : String(cause) }));
    return refusal(new ProxyRefused({ status: 502, message: "Kael could not reach the model provider." }));
  }
}
