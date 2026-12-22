import { SANDBOX_RELAY_PATH } from "@kael/backend/convex/lib/sandboxRelayTicket";
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { MODEL_PROXY_PATH } from "#/lib/model-proxy-grant";
import { relaySandbox } from "#/lib/sandbox-relay-server";

export default createServerEntry({
  async fetch(request, options) {
    const { pathname } = new URL(request.url);
    if (pathname === SANDBOX_RELAY_PATH) return relaySandbox(request);
    if (pathname.startsWith(`${MODEL_PROXY_PATH}/`)) {
      const { proxyModelRequest } = await import("#/lib/model-proxy-server");
      return proxyModelRequest(request);
    }
    return handler.fetch(request, options);
  },
});
