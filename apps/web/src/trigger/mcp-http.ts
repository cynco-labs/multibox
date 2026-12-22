import { createGuardedFetch, isGuardedFetchError } from "guarded-fetch";
import { Layer, Predicate } from "effect";

import { guardedFetch, McpError, McpHttp } from "#/lib/mcp-http-server";

const isBlocked = (error: unknown) =>
  Predicate.isError(error) && [error, error.cause].some((cause) => isGuardedFetchError(cause) && cause.code === "hostname_unsafe");

export const WorkerMcpHttpLayer = Layer.sync(McpHttp, () => {
  const send = createGuardedFetch();
  return McpHttp.of({
    fetch: guardedFetch((url, init) => send(url, init).catch((error: unknown) => {
      throw isBlocked(error) ? new McpError({ reason: "blocked" }) : error;
    })),
  });
});
