import "@tanstack/react-start/server-only";

import { Effect } from "effect";

import { consumeRouteLimit, NO_STORE_HEADERS, rateLimitedApiError } from "#/lib/api-route-server";
import { finishMcpSignIn, McpSignInError, startMcpSignIn } from "#/lib/mcp-oauth-server";
import type { McpSignInOutcome } from "#/lib/mcp-servers";
import { WorkOSSession } from "#/lib/workos-session";

const redirect = (location: string) => new Response(null, {
  status: 303,
  headers: { ...NO_STORE_HEADERS, Location: location, "Referrer-Policy": "no-referrer" },
});

const settings = (outcome: McpSignInOutcome) => redirect(`/dashboard?settings=mcp&mcp=${outcome}`);

const signInFailed = (error: unknown) => error instanceof McpSignInError
  ? Effect.succeed(settings(error.outcome))
  : rateLimitedApiError(error)
    ? Effect.succeed(settings("limited"))
    : Effect.as(Effect.logWarning("An MCP server sign-in failed", error), settings("failed"));

const signedIn = WorkOSSession.use((session) => session.requireAuth);

export const beginMcpSignIn = (request: Request) => {
  const url = new URL(request.url);
  return signedIn.pipe(
    Effect.tap(() => consumeRouteLimit("mcpServer")),
    Effect.flatMap((auth) => startMcpSignIn(auth, url.searchParams.get("server") ?? "", url.origin)),
    Effect.map(redirect),
    Effect.catch(signInFailed),
  );
};

export const completeMcpSignIn = (request: Request) => signedIn.pipe(
  Effect.flatMap((auth) => finishMcpSignIn(auth, new URL(request.url).searchParams)),
  Effect.map(() => settings("connected")),
  Effect.catch(signInFailed),
);
