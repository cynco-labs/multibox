import "@tanstack/react-start/server-only";

import { createMCPClient, MCPClientError } from "@ai-sdk/mcp";
import { type McpConnection, McpToolError, type McpToolDefinition, mcpTools, modelTools } from "@kael/agent";
import type { ToolSet } from "ai";
import { Cause, Effect, Result, Scope } from "effect";

import { McpError, mcpError, McpHttp } from "#/lib/mcp-http-server";
import { mcpAccessToken } from "#/lib/mcp-oauth-server";
import { type McpServer, readMcpSecret, readMcpServers } from "#/lib/mcp-store-server";
import type { WorkOSClient } from "#/lib/workos-client";

const CONNECT_TIMEOUT_MS = 8_000;
const CLOSE_TIMEOUT_MS = 2_000;
const CALL_TIMEOUT_MS = 5 * 60_000;
const MAX_LISTED_TOOLS = 500;
const MAX_PAGES = 20;
const MAX_ERROR_CHARS = 2_000;

type McpServices = McpHttp | WorkOSClient;

const credentials = Effect.fnUntraced(function* (userId: string, server: McpServer) {
  const run = Effect.runPromiseWith(yield* Effect.context<McpServices>());
  if (server.auth === "none") return { header: () => undefined, refresh: undefined, secrets: () => [] };
  if (server.auth === "oauth") {
    const used = new Set<string>();
    let token = yield* mcpAccessToken(userId, server);
    used.add(token);
    return {
      header: () => ({ name: "Authorization", value: `Bearer ${token}` }),
      refresh: async (refused: string) => {
        if (refused === `Bearer ${token}`) token = await run(mcpAccessToken(userId, server, token));
        used.add(token);
      },
      secrets: () => [...used],
    };
  }
  const header = (yield* readMcpSecret(userId, server.id))?.header;
  if (!header) return yield* new McpError({ reason: "sign-in" });
  return { header: () => header, refresh: undefined, secrets: () => [header.value, header.value.replace(/^Bearer /, "")] };
});

type Credentials = Effect.Success<ReturnType<typeof credentials>>;

function authorizedFetch(send: typeof fetch, { header, refresh }: Credentials): typeof fetch {
  const attempt = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const sent = header();
    if (sent) headers.set(sent.name, sent.value);
    return { sent, response: await send(input, { ...init, headers }) };
  };
  return async (input, init) => {
    if (init?.method === "DELETE") return (await attempt(input, { ...init, signal: AbortSignal.timeout(CLOSE_TIMEOUT_MS) })).response;
    let { sent, response } = await attempt(input, init);
    if (response.status === 401 && refresh && sent) {
      await response.body?.cancel();
      await refresh(sent.value);
      ({ response } = await attempt(input, init));
    }
    if (response.status !== 401 && response.status !== 403) return response;
    await response.body?.cancel();
    throw new McpError({ reason: "sign-in" });
  };
}

function redact(text: string, secrets: readonly string[]) {
  return secrets.filter((secret) => secret.length >= 8).reduce((redacted, secret) => redacted.replaceAll(secret, "[redacted]"), text);
}

const redactResult = (result: unknown, secrets: readonly string[]): unknown =>
  JSON.parse(redact(JSON.stringify(result) ?? "null", secrets.map((secret) => JSON.stringify(secret).slice(1, -1))));

function toolError(server: McpServer, error: unknown, secrets: readonly string[]) {
  if (MCPClientError.isInstance(error) && error.code !== undefined) {
    return new McpToolError({ message: `${server.name} refused the call: ${redact(error.message, secrets).slice(0, MAX_ERROR_CHARS)}` });
  }
  return new McpToolError({ message: `The call to ${server.name} failed: ${mcpError(error).message}. It may still have taken effect.` });
}

export const connectMcpServer = Effect.fn("connectMcpServer")(function* (userId: string, server: McpServer) {
  const { fetch } = yield* McpHttp;
  const access = yield* credentials(userId, server);
  const client = yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: (signal) => createMCPClient({
        transport: { type: "http", url: server.url, fetch: authorizedFetch(fetch, access) },
        clientName: "Kael",
        version: "1.0.0",
        initializationOptions: { signal, timeout: CONNECT_TIMEOUT_MS },
        onUncaughtError: () => undefined,
      }),
      catch: mcpError,
    }),
    (opened) => Effect.ignoreCause(Effect.promise(() => opened.close())),
    { interruptible: true },
  );
  const tools = yield* Effect.tryPromise({
    try: async (signal) => {
      const listed: McpToolDefinition[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES && listed.length < MAX_LISTED_TOOLS; page += 1) {
        const result = await client.listTools({ ...(cursor ? { params: { cursor } } : {}), options: { signal, timeout: CONNECT_TIMEOUT_MS } });
        listed.push(...result.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })));
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      return listed.slice(0, MAX_LISTED_TOOLS);
    },
    catch: mcpError,
  });
  const secrets = () => [server.url, ...access.secrets()];
  return {
    name: server.name,
    slug: server.slug,
    tools,
    call: (name, input) => Effect.tryPromise({
      try: async (signal) => redactResult(await client.callTool({ name, arguments: input, options: { signal, timeout: CALL_TIMEOUT_MS } }), secrets()),
      catch: (error) => toolError(server, error, secrets()),
    }),
  } satisfies McpConnection;
}, (effect) => Effect.timeoutOrElse(effect, {
  duration: CONNECT_TIMEOUT_MS,
  orElse: () => Effect.fail(new McpError({ reason: "timeout" })),
}));

export interface TurnMcpTools {
  readonly tools: ToolSet;
  readonly note?: string | undefined;
}

const missingNote = (lines: readonly string[]) => lines.length === 0 ? undefined : [
  "Some of the user's MCP servers are not fully available this turn. If the task needs one, tell the user which and why instead of working around it.",
  ...lines.map((line) => `- ${line}`),
].join("\n");

export const turnMcpTools = Effect.fn("turnMcpTools")(function* (userId: string, projectId: string) {
  const servers = (yield* readMcpServers(userId))
    .filter(({ enabled, projectIds }) => enabled && (projectIds?.includes(projectId) ?? true));
  const scope = yield* Effect.acquireRelease(Scope.make("parallel"), (opened, exit) => Scope.close(opened, exit));
  const connections = yield* Effect.forEach(servers, (server) => connectMcpServer(userId, server).pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
      const reason = mcpError(Cause.squash(cause));
      return Effect.logWarning("An MCP server is missing from this turn").pipe(
        Effect.annotateLogs({ serverId: server.id, reason: reason.reason, status: reason.status }),
        Effect.andThen(Effect.fail(`${server.name}: ${reason.message}.`)),
      );
    }),
    Effect.result,
  ), { concurrency: "unbounded" }).pipe(Scope.provide(scope));
  const { tools, omitted } = mcpTools(connections.flatMap((connection) => Result.isSuccess(connection) ? [connection.success] : []));
  const note = missingNote([
    ...connections.flatMap((connection) => Result.isFailure(connection) ? [connection.failure] : []),
    ...omitted.map(({ name, count }) => `${name}: ${count} of its tools were left out, because the turn already has as many as Kael allows or their definitions are too long.`),
  ]);
  return {
    tools: modelTools(tools, (effect, signal) => Effect.runPromise(effect, signal ? { signal } : undefined)),
    note,
  } satisfies TurnMcpTools;
}, Effect.catchCause((cause) => Cause.hasInterruptsOnly(cause)
  ? Effect.interrupt
  : Effect.as(Effect.logWarning("Could not load the turn's MCP servers", Cause.squash(cause)), {
      tools: {},
      note: missingNote(["Kael could not read the user's MCP server list."]),
    } satisfies TurnMcpTools)));
