import { createFileRoute } from "@tanstack/react-router";

import { runRoute } from "#/lib/api-route-server";
import { beginMcpSignIn } from "#/lib/mcp-sign-in-server";

export const Route = createFileRoute("/api/mcp/connect")({
  server: { handlers: { POST: ({ request }) => runRoute(request, beginMcpSignIn(request)) } },
});
