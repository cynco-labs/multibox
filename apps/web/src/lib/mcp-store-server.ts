import "@tanstack/react-start/server-only";

import { randomUUID } from "node:crypto";

import { Effect, Option, Schema } from "effect";

import { ApiError } from "#/lib/api-route-server";
import { publicHttpsUrl } from "#/lib/mcp-http-server";
import { MAX_MCP_SERVERS, MCP_AUTH_KINDS } from "#/lib/mcp-servers";
import { vaultStore } from "#/lib/workos-vault-store";

const MAX_URL_CHARS = 1_000;
const MAX_SLUG_CHARS = 20;

const McpServer = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  slug: Schema.String,
  url: Schema.String,
  auth: Schema.Literals(MCP_AUTH_KINDS),
  headerName: Schema.optionalKey(Schema.String),
  enabled: Schema.Boolean,
  projectIds: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type McpServer = typeof McpServer.Type;

const issuedBy = {
  issuer: Schema.optional(Schema.String),
  authorization_server: Schema.optional(Schema.String),
  token_endpoint: Schema.optional(Schema.String),
};

export const McpOAuthClient = Schema.Struct({
  client_id: Schema.String,
  client_secret: Schema.optional(Schema.String),
  ...issuedBy,
});
export type McpOAuthClient = typeof McpOAuthClient.Type;

export const McpOAuthTokens = Schema.Struct({
  access_token: Schema.String,
  token_type: Schema.String,
  refresh_token: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
  ...issuedBy,
});
export type McpOAuthTokens = typeof McpOAuthTokens.Type;

const McpSecret = Schema.Struct({
  header: Schema.optionalKey(Schema.Struct({ name: Schema.String, value: Schema.String })),
  oauth: Schema.optionalKey(Schema.Struct({
    client: McpOAuthClient,
    redirectUrl: Schema.String,
    resourceMetadataUrl: Schema.optionalKey(Schema.String),
    tokens: Schema.optionalKey(McpOAuthTokens),
    expiresAt: Schema.optionalKey(Schema.Number),
    refreshingUntil: Schema.optionalKey(Schema.Number),
  })),
  attempt: Schema.optionalKey(Schema.Struct({
    state: Schema.String,
    sessionId: Schema.String,
    verifier: Schema.String,
    client: McpOAuthClient,
    redirectUrl: Schema.String,
    resourceMetadataUrl: Schema.optionalKey(Schema.String),
    issuerRequired: Schema.Boolean,
    expiresAt: Schema.Number,
  })),
});
export type McpSecret = typeof McpSecret.Type;

const servers = vaultStore("mcp-servers", Schema.Array(McpServer));
const secrets = vaultStore("mcp-secrets", McpSecret);

const secretKey = (userId: string, serverId: string) => JSON.stringify([userId, serverId]);

const refuse = (message: string) => new ApiError({ status: 400, code: "INVALID_MCP_SERVER", message });
const notFound = () => new ApiError({ status: 404, code: "MCP_SERVER_NOT_FOUND", message: "That MCP server is no longer connected." });

const Text = (max: number) => Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(max));
const ProjectIds = Schema.Array(Schema.String.check(Schema.isMaxLength(64))).check(Schema.isMaxLength(100));

const AuthInput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("none") }),
  Schema.Struct({ kind: Schema.Literal("oauth") }),
  Schema.Struct({ kind: Schema.Literal("token"), token: Text(4_096) }),
  Schema.Struct({ kind: Schema.Literal("header"), name: Text(100), value: Text(4_096) }),
]);
type AuthInput = typeof AuthInput.Type;

export const AddMcpServer = Schema.Struct({
  name: Text(60),
  url: Text(MAX_URL_CHARS),
  auth: AuthInput,
  projectIds: Schema.optionalKey(ProjectIds),
});

export const ChangeMcpServer = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  projectIds: Schema.optionalKey(Schema.NullOr(ProjectIds)),
  auth: Schema.optionalKey(AuthInput),
});

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const HEADER_VALUE = /^[\x20-\x7e]+$/;
const RESERVED_HEADER = /^(accept|accept-encoding|connection|content-.*|cookie|expect|host|keep-alive|te|trailer|transfer-encoding|upgrade|user-agent|(mcp|proxy|sec|cf|x-forwarded)-.*)$/i;

function secretHeader(auth: AuthInput): Effect.Effect<McpSecret["header"], ApiError> {
  if (auth.kind === "none" || auth.kind === "oauth") return Effect.succeed(undefined);
  if (auth.kind === "token") {
    const token = auth.token.replace(/^bearer\s+/i, "");
    return /^[\x21-\x7e]+$/.test(token)
      ? Effect.succeed({ name: "Authorization", value: `Bearer ${token}` })
      : Effect.fail(refuse("An access token cannot contain spaces or special characters."));
  }
  if (!HEADER_NAME.test(auth.name) || RESERVED_HEADER.test(auth.name)) return Effect.fail(refuse("Kael cannot send a header with that name."));
  if (!HEADER_VALUE.test(auth.value)) return Effect.fail(refuse("A header value can use only plain text on one line."));
  return Effect.succeed({ name: auth.name, value: auth.value });
}

function uniqueSlug(name: string, taken: ReadonlySet<string>) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, MAX_SLUG_CHARS).replace(/^-|-$/g, "") || "server";
  let slug = base;
  for (let count = 2; taken.has(slug); count += 1) slug = `${base}-${count}`;
  return slug;
}

export const readMcpServers = (userId: string) =>
  Effect.map(servers.get(userId), Option.getOrElse((): readonly McpServer[] => []));

export const mcpServer = Effect.fnUntraced(function* (userId: string, serverId: string) {
  const server = (yield* readMcpServers(userId)).find(({ id }) => id === serverId);
  return server ?? (yield* notFound());
});

export const readMcpSecret = (userId: string, serverId: string) =>
  Effect.map(secrets.get(secretKey(userId, serverId)), Option.getOrUndefined);

const removeSecret = (userId: string, serverId: string) => secrets.remove(secretKey(userId, serverId));

export const saveMcpSecret = Effect.fnUntraced(function* (userId: string, serverId: string, change: (secret: McpSecret) => McpSecret) {
  yield* mcpServer(userId, serverId);
  yield* secrets.update(secretKey(userId, serverId), (current) =>
    Effect.succeed({ value: change(Option.getOrElse(current, (): McpSecret => ({}))) }));
  yield* mcpServer(userId, serverId).pipe(Effect.tapError(() => removeSecret(userId, serverId)));
});

export const changeMcpSecret = <E>(userId: string, serverId: string, change: (secret: McpSecret | undefined) => Effect.Effect<McpSecret, E>) =>
  secrets.update(secretKey(userId, serverId), (current) =>
    Effect.map(change(Option.getOrUndefined(current)), (value) => ({ value })));

const changeServer = (userId: string, serverId: string, change: (server: McpServer) => McpServer) =>
  servers.update(userId, (current) => {
    const list = Option.getOrElse(current, (): readonly McpServer[] => []);
    return list.some(({ id }) => id === serverId)
      ? Effect.succeed({ value: list.map((server) => server.id === serverId ? change(server) : server) })
      : Effect.fail(notFound());
  });

const dropServer = (userId: string, serverId: string) =>
  servers.update(userId, (current) => Effect.succeed({
    value: Option.getOrElse(current, (): readonly McpServer[] => []).filter(({ id }) => id !== serverId),
  }));

export const addMcpServer = Effect.fn("addMcpServer")(function* (userId: string, input: typeof AddMcpServer.Type) {
  const url = publicHttpsUrl(input.url);
  if (!url) return yield* refuse("Enter a public address that starts with https://.");
  url.hash = "";
  const header = yield* secretHeader(input.auth);
  const id = randomUUID();
  yield* servers.update(userId, (current) => {
    const list = Option.getOrElse(current, (): readonly McpServer[] => []);
    if (list.length >= MAX_MCP_SERVERS) return Effect.fail(refuse(`You can connect up to ${MAX_MCP_SERVERS} MCP servers.`));
    const server: McpServer = {
      id,
      name: input.name,
      slug: uniqueSlug(input.name, new Set(list.map(({ slug }) => slug))),
      url: url.href,
      auth: input.auth.kind,
      ...(input.auth.kind === "header" ? { headerName: input.auth.name } : {}),
      enabled: true,
      ...(input.projectIds ? { projectIds: input.projectIds } : {}),
    };
    return Effect.succeed({ value: [...list, server] });
  });
  if (header) {
    yield* saveMcpSecret(userId, id, () => ({ header })).pipe(Effect.tapError(() => Effect.ignore(dropServer(userId, id))));
  }
  return id;
});

export const updateMcpServer = Effect.fn("updateMcpServer")(function* (userId: string, serverId: string, input: typeof ChangeMcpServer.Type) {
  const { auth, enabled, projectIds } = input;
  if (auth) {
    const header = yield* secretHeader(auth);
    yield* mcpServer(userId, serverId);
    if (header) yield* saveMcpSecret(userId, serverId, () => ({ header }));
    else yield* removeSecret(userId, serverId);
  }
  yield* changeServer(userId, serverId, ({ projectIds: chosen, headerName, ...server }) => {
    const kind = auth?.kind ?? server.auth;
    const header = auth?.kind === "header" ? auth.name : auth ? undefined : headerName;
    const projects = projectIds === undefined ? chosen : projectIds ?? undefined;
    return {
      ...server,
      auth: kind,
      enabled: enabled ?? server.enabled,
      ...(header ? { headerName: header } : {}),
      ...(projects ? { projectIds: projects } : {}),
    };
  });
});

export const removeMcpServer = Effect.fn("removeMcpServer")(function* (userId: string, serverId: string) {
  yield* removeSecret(userId, serverId);
  yield* dropServer(userId, serverId);
  yield* removeSecret(userId, serverId);
});

export const forgetMcpServers = Effect.fn("forgetMcpServers")(function* (userId: string) {
  const known = yield* readMcpServers(userId);
  const forgetSecrets = Effect.forEach(known, ({ id }) => removeSecret(userId, id), { concurrency: 4, discard: true });
  yield* forgetSecrets;
  yield* servers.remove(userId);
  yield* forgetSecrets;
});
