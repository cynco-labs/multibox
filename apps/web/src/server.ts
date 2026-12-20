import { SANDBOX_RELAY_PATH } from "@multibox/backend/convex/lib/sandboxRelayTicket";
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { relaySandbox } from "#/lib/sandbox-relay-server";

export default createServerEntry({
  fetch(request, options) {
    if (new URL(request.url).pathname === SANDBOX_RELAY_PATH) return relaySandbox(request);
    return handler.fetch(request, options);
  },
});
