import { createFileRoute } from "@tanstack/react-router";

import { runRoute } from "#/lib/api-route-server";
import { completeMcpSignIn } from "#/lib/mcp-sign-in-server";

export const Route = createFileRoute("/api/mcp/callback")({
  server: { handlers: { GET: ({ request }) => runRoute(request, completeMcpSignIn(request)) } },
});
