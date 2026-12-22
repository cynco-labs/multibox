import { api } from "@kael/backend/convex/_generated/api";
import { createFileRoute } from "@tanstack/react-router";
import { Effect, Schema } from "effect";

import { ApiError, decodeBody, NO_STORE_HEADERS, runRoute } from "#/lib/api-route-server";
import { hintAutomationRun } from "#/lib/automation-server";
import { ConvexServer } from "#/lib/convex-server";
import { WorkOSSession } from "#/lib/workos-session";

const runNow = Effect.fn("automations.runNow")(function* () {
  const { user, organizationId } = yield* WorkOSSession.use((session) => session.requireAuth);
  const { automationId } = yield* decodeBody(
    Schema.Struct({ automationId: Schema.NonEmptyString }),
    new ApiError({ status: 400, code: "INVALID_REQUEST", message: "Name the automation to run." }),
  );
  const fired = yield* ConvexServer.use((convex) => convex.mutation(api.automations.runNow, { automationId }));
  if (fired.status === "pending") yield* hintAutomationRun({ runId: fired.runId, authorId: user.id, organizationId });
  return Response.json({ status: fired.status, reason: fired.reason }, { headers: NO_STORE_HEADERS });
});

export const Route = createFileRoute("/api/automations/run")({
  server: {
    handlers: {
      POST: ({ request }) => runRoute(request, runNow(), {
        status: 500, code: "AUTOMATION_RUN_FAILED", message: "Could not run the automation. Try again.",
      }),
    },
  },
});
