import { createFileRoute } from "@tanstack/react-router";
import { Effect, Schema } from "effect";

import { ApiError, decodeBody, NO_STORE_HEADERS, runRoute, withRouteLimit } from "#/lib/api-route-server";
import { connectMcpServer } from "#/lib/mcp-client-server";
import { mcpServer } from "#/lib/mcp-store-server";
import type { McpTestResponse } from "#/lib/mcp-servers";
import { WorkOSSession } from "#/lib/workos-session";

const MAX_DESCRIPTION_CHARS = 300;
const invalid = new ApiError({ status: 400, code: "INVALID_MCP_REQUEST", message: "Choose a server to test." });

const listTools = Effect.gen(function* () {
  const { user } = yield* WorkOSSession.use((session) => session.requireAuth);
  const { id } = yield* decodeBody(Schema.Struct({ id: Schema.String }), invalid);
  const server = yield* mcpServer(user.id, id);
  const { tools } = yield* connectMcpServer(user.id, server).pipe(Effect.catchTag("McpError", (error) => Effect.fail(new ApiError({
    status: 422,
    code: "MCP_SERVER_UNAVAILABLE",
    message: `Could not connect to ${server.name}: ${error.message}.`,
  }))));
  const shown = tools.map(({ name, description }) => ({ name, description: description?.slice(0, MAX_DESCRIPTION_CHARS) }));
  return Response.json({ tools: shown } satisfies McpTestResponse, { headers: NO_STORE_HEADERS });
}).pipe(Effect.scoped);

export const Route = createFileRoute("/api/mcp/tools")({
  server: {
    handlers: {
      POST: ({ request }) => runRoute(request, listTools.pipe(withRouteLimit("mcpServer")), {
        status: 500, code: "MCP_REQUEST_FAILED", message: "Could not test the server.",
      }),
    },
  },
});
