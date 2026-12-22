import { createFileRoute } from "@tanstack/react-router";

import { mcpClientDocument } from "#/lib/mcp-oauth-server";

export const Route = createFileRoute("/api/mcp/client")({
  server: {
    handlers: {
      GET: ({ request }) => Response.json(mcpClientDocument(new URL(request.url).origin), { headers: { "Cache-Control": "public, max-age=3600" } }),
    },
  },
});
