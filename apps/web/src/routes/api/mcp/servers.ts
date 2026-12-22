import { createFileRoute } from "@tanstack/react-router";
import { Effect, Schema } from "effect";

import { ApiError, decodeBody, NO_STORE_HEADERS, runRoute, withRouteLimit } from "#/lib/api-route-server";
import { AddMcpServer, addMcpServer, ChangeMcpServer, readMcpSecret, readMcpServers, removeMcpServer, updateMcpServer } from "#/lib/mcp-store-server";
import type { McpServersResponse } from "#/lib/mcp-servers";
import { WorkOSSession } from "#/lib/workos-session";

const ServerId = Schema.Struct({ id: Schema.String });
const invalid = new ApiError({ status: 400, code: "INVALID_MCP_REQUEST", message: "Check the server's name, address and access details." });

const userId = Effect.map(WorkOSSession.use((session) => session.requireAuth), ({ user }) => user.id);

const respondWithServers = Effect.fnUntraced(function* (user: string) {
  const servers = yield* Effect.forEach(yield* readMcpServers(user), (server) => server.auth === "oauth"
    ? Effect.map(readMcpSecret(user, server.id), (secret) => ({ ...server, signedIn: Boolean(secret?.oauth?.tokens) }))
    : Effect.succeed(server), { concurrency: 5 });
  return Response.json({ servers } satisfies McpServersResponse, { headers: NO_STORE_HEADERS });
});

const add = Effect.gen(function* () {
  const user = yield* userId;
  yield* addMcpServer(user, yield* decodeBody(AddMcpServer, invalid));
  return yield* respondWithServers(user);
});

const change = Effect.gen(function* () {
  const user = yield* userId;
  const { id, ...changes } = yield* decodeBody(Schema.Struct({ ...ServerId.fields, ...ChangeMcpServer.fields }), invalid);
  yield* updateMcpServer(user, id, changes);
  return yield* respondWithServers(user);
});

const remove = Effect.gen(function* () {
  const user = yield* userId;
  const { id } = yield* decodeBody(ServerId, invalid);
  yield* removeMcpServer(user, id);
  return yield* respondWithServers(user);
});

const failed = (message: string) => ({ status: 500, code: "MCP_REQUEST_FAILED", message });

export const Route = createFileRoute("/api/mcp/servers")({
  server: {
    handlers: {
      GET: ({ request }) => runRoute(request, Effect.flatMap(userId, respondWithServers), failed("Could not load your MCP servers.")),
      POST: ({ request }) => runRoute(request, add.pipe(withRouteLimit("mcpServer")), failed("Could not add the server.")),
      PATCH: ({ request }) => runRoute(request, change.pipe(withRouteLimit("mcpServer")), failed("Could not change the server.")),
      DELETE: ({ request }) => runRoute(request, remove.pipe(withRouteLimit("mcpServer")), failed("Could not remove the server.")),
    },
  },
});
