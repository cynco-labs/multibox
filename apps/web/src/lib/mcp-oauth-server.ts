import "@tanstack/react-start/server-only";

import { randomBytes } from "node:crypto";

import { auth, MCPClientOAuthError } from "@ai-sdk/mcp";
import { Clock, Effect, Fiber, Option, Schedule, Schema } from "effect";

import { McpError, McpHttp, publicHttpsUrl } from "#/lib/mcp-http-server";
import { MCP_API, type McpSignInOutcome } from "#/lib/mcp-servers";
import { changeMcpSecret, mcpServer, readMcpSecret, saveMcpSecret, type McpOAuthClient, type McpOAuthTokens, type McpServer, type McpSecret } from "#/lib/mcp-store-server";
import type { WorkOSAuth } from "#/lib/workos-session";

type OAuthProvider = Parameters<typeof auth>[0];
type Attempt = NonNullable<McpSecret["attempt"]>;

const FLOW_TIMEOUT_MS = 20_000;
const ATTEMPT_MS = 15 * 60_000;
const LEASE_MS = 45_000;
const EXPIRY_MARGIN_MS = 60_000;

export const mcpCallbackUrl = (origin: string) => `${origin}${MCP_API}/callback`;
export const mcpClientDocumentUrl = (origin: string) => `${origin}${MCP_API}/client`;

const clientMetadata = (redirectUrl: string) => ({
  client_name: "Kael",
  client_uri: new URL(redirectUrl).origin,
  redirect_uris: [redirectUrl],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
});

export const mcpClientDocument = (origin: string) =>
  ({ client_id: mcpClientDocumentUrl(origin), ...clientMetadata(mcpCallbackUrl(origin)) });

export class McpSignInError extends Schema.TaggedError<McpSignInError>()("McpSignInError", {
  outcome: Schema.Literals(["declined", "expired", "failed", "unsupported"] satisfies McpSignInOutcome[]),
}) {
  override get message() {
    return `MCP sign-in ended: ${this.outcome}`;
  }
}

const ServerMetadata = Schema.Struct({
  authorization_endpoint: Schema.String,
  authorization_response_iss_parameter_supported: Schema.optional(Schema.Boolean),
  client_id_metadata_document_supported: Schema.optional(Schema.Boolean),
  registration_endpoint: Schema.optional(Schema.String),
});
const decodeMetadata = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMetadata));

function bounded(send: typeof fetch): typeof fetch {
  const deadline = AbortSignal.timeout(FLOW_TIMEOUT_MS);
  return (input, init) => send(input, { ...init, signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline });
}

function watchMetadata(send: typeof fetch) {
  let metadata: typeof ServerMetadata.Type | undefined;
  const watched: typeof fetch = async (input, init) => {
    const response = await send(input, init);
    const url = input instanceof Request ? input.url : String(input);
    if (response.ok && /\/\.well-known\/(oauth-authorization-server|openid-configuration)/.test(url)) {
      metadata = Option.getOrUndefined(decodeMetadata(await response.clone().text())) ?? metadata;
    }
    return response;
  };
  return { fetch: watched, metadata: () => metadata };
}

function challenge(response: Response) {
  const header = response.headers.get("www-authenticate") ?? "";
  const field = (name: string) => new RegExp(`(?:^|[,\\s])${name}="([^"]*)"`, "i").exec(header)?.[1];
  const resourceMetadataUrl = field("resource_metadata");
  return {
    scope: field("scope"),
    resourceMetadataUrl: resourceMetadataUrl && publicHttpsUrl(resourceMetadataUrl) ? resourceMetadataUrl : undefined,
  };
}

const askForChallenge = async (send: typeof fetch, url: string) => {
  const response = await send(url, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Kael", version: "1.0.0" } },
    }),
  });
  await response.body?.cancel();
  return challenge(response);
};

const unexpected = (): never => {
  throw new McpSignInError({ outcome: "failed" });
};

export const startMcpSignIn = Effect.fn("startMcpSignIn")(function* (user: WorkOSAuth, serverId: string, origin: string) {
  const server = yield* mcpServer(user.user.id, serverId);
  if (server.auth !== "oauth" || !user.sessionId) return yield* new McpSignInError({ outcome: "failed" });
  const { fetch } = yield* McpHttp;
  const redirectUrl = mcpCallbackUrl(origin);
  const state = `${server.id}.${randomBytes(32).toString("base64url")}`;
  const now = yield* Clock.currentTimeMillis;
  const started = yield* Effect.tryPromise({
    try: async () => {
      const send = watchMetadata(bounded(fetch));
      const { scope, resourceMetadataUrl } = await askForChallenge(send.fetch, server.url);
      let client: McpOAuthClient | undefined;
      let verifier: string | undefined;
      let location: URL | undefined;
      const provider: OAuthProvider = {
        redirectUrl,
        clientMetadata: clientMetadata(redirectUrl),
        state: () => state,
        tokens: () => undefined,
        saveTokens: unexpected,
        clientInformation: () => {
          const metadata = send.metadata();
          if (metadata?.client_id_metadata_document_supported && publicHttpsUrl(origin)) client = { client_id: mcpClientDocumentUrl(origin) };
          else if (metadata && !metadata.registration_endpoint) throw new McpSignInError({ outcome: "unsupported" });
          return client;
        },
        saveClientInformation: (information) => { client = information; },
        saveCodeVerifier: (value) => { verifier = value; },
        codeVerifier: unexpected,
        redirectToAuthorization: (url) => { location = url; },
      };
      await auth(provider, {
        serverUrl: server.url,
        fetchFn: send.fetch,
        ...(scope ? { scope } : {}),
        ...(resourceMetadataUrl ? { resourceMetadataUrl: new URL(resourceMetadataUrl) } : {}),
      });
      if (!client?.issuer || !verifier || !location || !publicHttpsUrl(location)) return unexpected();
      const attempt: Attempt = {
        state,
        sessionId: user.sessionId,
        verifier,
        client,
        redirectUrl,
        ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}),
        issuerRequired: send.metadata()?.authorization_response_iss_parameter_supported === true,
        expiresAt: now + ATTEMPT_MS,
      };
      return { attempt, location: location.href };
    },
    catch: (error) => error instanceof McpSignInError ? error : new McpSignInError({ outcome: "failed" }),
  });
  yield* saveMcpSecret(user.user.id, server.id, (secret) => ({ ...secret, attempt: started.attempt }));
  return started.location;
});

const takeAttempt = Effect.fnUntraced(function* (user: WorkOSAuth, state: string) {
  const expired = new McpSignInError({ outcome: "expired" });
  const serverId = state.split(".")[0] ?? "";
  const server = yield* mcpServer(user.user.id, serverId).pipe(Effect.catchTag("ApiError", () => Effect.fail(expired)));
  const now = yield* Clock.currentTimeMillis;
  let taken: Attempt | undefined;
  yield* changeMcpSecret(user.user.id, server.id, (secret) => {
    const { attempt, ...rest } = secret ?? {};
    if (!attempt || attempt.state !== state || attempt.sessionId !== user.sessionId || attempt.expiresAt <= now) return Effect.fail(expired);
    taken = attempt;
    return Effect.succeed(rest);
  });
  return taken ? { server, attempt: taken } : yield* expired;
});

function expiry(tokens: { readonly expires_in?: number | undefined }, now: number) {
  return tokens.expires_in === undefined ? {} : { expiresAt: now + tokens.expires_in * 1_000 };
}

export const finishMcpSignIn = Effect.fn("finishMcpSignIn")(function* (user: WorkOSAuth, params: URLSearchParams) {
  const { server, attempt } = yield* takeAttempt(user, params.get("state") ?? "");
  const issuer = params.get("iss");
  if (issuer === null ? attempt.issuerRequired : issuer !== attempt.client.issuer) return yield* new McpSignInError({ outcome: "failed" });
  const code = params.get("code");
  if (params.has("error") || !code) return yield* new McpSignInError({ outcome: "declined" });
  const { fetch } = yield* McpHttp;
  const now = yield* Clock.currentTimeMillis;
  const oauth = yield* Effect.tryPromise({
    try: async () => {
      let saved: { tokens: McpOAuthTokens; expiresAt?: number } | undefined;
      await auth({
        redirectUrl: attempt.redirectUrl,
        clientMetadata: clientMetadata(attempt.redirectUrl),
        clientInformation: () => attempt.client,
        storedState: () => attempt.state,
        tokens: () => undefined,
        saveTokens: (tokens) => { saved = { tokens, ...expiry(tokens, now) }; },
        saveCodeVerifier: unexpected,
        codeVerifier: () => attempt.verifier,
        redirectToAuthorization: unexpected,
      }, {
        serverUrl: server.url,
        authorizationCode: code,
        callbackState: attempt.state,
        fetchFn: bounded(fetch),
        ...(issuer === null ? {} : { callbackIssuer: issuer }),
        ...(attempt.resourceMetadataUrl ? { resourceMetadataUrl: new URL(attempt.resourceMetadataUrl) } : {}),
      });
      return saved ?? unexpected();
    },
    catch: () => new McpSignInError({ outcome: "failed" }),
  });
  const { client, redirectUrl, resourceMetadataUrl } = attempt;
  yield* saveMcpSecret(user.user.id, server.id, () => ({
    oauth: { client, redirectUrl, ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}), ...oauth },
  }));
});

class RefreshBusy extends Schema.TaggedError<RefreshBusy>()("RefreshBusy", {}) {}

type Refreshed =
  | { readonly status: "refreshed"; readonly tokens: McpOAuthTokens; readonly expiresAt?: number }
  | { readonly status: "rejected" | "refused" | "unavailable" };

const requestRefresh = (server: McpServer, oauth: NonNullable<McpSecret["oauth"]>, tokens: McpOAuthTokens, send: typeof fetch, now: number) =>
  Effect.promise(async (): Promise<Refreshed> => {
    let refreshed: Refreshed | undefined;
    let rejected = false;
    try {
      await auth({
        redirectUrl: oauth.redirectUrl,
        clientMetadata: clientMetadata(oauth.redirectUrl),
        clientInformation: () => oauth.client,
        saveClientInformation: () => undefined,
        tokens: () => rejected ? undefined : tokens,
        saveTokens: (next) => { refreshed = { status: "refreshed", tokens: next, ...expiry(next, now) }; },
        invalidateCredentials: (scope) => { rejected ||= scope === "tokens"; },
        saveCodeVerifier: () => undefined,
        codeVerifier: unexpected,
        redirectToAuthorization: () => undefined,
      }, {
        serverUrl: server.url,
        fetchFn: send,
        ...(oauth.resourceMetadataUrl ? { resourceMetadataUrl: new URL(oauth.resourceMetadataUrl) } : {}),
      });
      return refreshed ?? { status: rejected ? "rejected" : "unavailable" };
    } catch (error) {
      return { status: rejected ? "rejected" : MCPClientOAuthError.isInstance(error) ? "refused" : "unavailable" };
    }
  });

const signInAgain = () => new McpError({ reason: "sign-in" });

const refreshTokens = Effect.fnUntraced(function* (userId: string, server: McpServer, tokens: McpOAuthTokens) {
  const { fetch } = yield* McpHttp;
  const now = yield* Clock.currentTimeMillis;
  const refreshingUntil = now + LEASE_MS;
  const leased = yield* changeMcpSecret<McpError | RefreshBusy>(userId, server.id, (secret) => {
    const oauth = secret?.oauth;
    if (!oauth?.tokens) return Effect.fail(signInAgain());
    if (oauth.tokens.access_token !== tokens.access_token || (oauth.refreshingUntil ?? 0) > now) return Effect.fail(new RefreshBusy());
    return Effect.succeed({ ...secret, oauth: { ...oauth, refreshingUntil } });
  });
  if (!leased.oauth) return yield* signInAgain();
  const result = yield* requestRefresh(server, leased.oauth, tokens, bounded(fetch), now);
  yield* changeMcpSecret(userId, server.id, (secret) => {
    const oauth = secret?.oauth;
    if (!oauth || oauth.refreshingUntil !== refreshingUntil) return Effect.fail(signInAgain());
    const { refreshingUntil: _lease, tokens: _tokens, expiresAt: _expiresAt, ...connection } = oauth;
    if (result.status === "refreshed") {
      const { tokens, expiresAt } = result;
      return Effect.succeed({ ...secret, oauth: { ...connection, tokens, ...(expiresAt === undefined ? {} : { expiresAt }) } });
    }
    if (result.status === "rejected") return Effect.succeed({ ...secret, oauth: connection });
    const { refreshingUntil: _released, ...unchanged } = oauth;
    return Effect.succeed({ ...secret, oauth: unchanged });
  });
  if (result.status === "refreshed") return result.tokens.access_token;
  return yield* result.status === "unavailable" ? new McpError({ reason: "unreachable" }) : signInAgain();
});

export const mcpAccessToken = Effect.fn("mcpAccessToken")(function* (userId: string, server: McpServer, refused?: string) {
  const oauth = (yield* readMcpSecret(userId, server.id))?.oauth;
  if (!oauth?.tokens) return yield* signInAgain();
  const { tokens, expiresAt } = oauth;
  const now = yield* Clock.currentTimeMillis;
  const fresh = expiresAt === undefined || expiresAt > now + (tokens.refresh_token ? EXPIRY_MARGIN_MS : 0);
  if (tokens.access_token !== refused && fresh) return tokens.access_token;
  if (!tokens.refresh_token) return yield* signInAgain();
  return yield* Fiber.join(yield* Effect.forkDetach(refreshTokens(userId, server, tokens)));
}, Effect.retry({ while: (error) => error instanceof RefreshBusy, schedule: Schedule.spaced("500 millis"), times: 30 }));
