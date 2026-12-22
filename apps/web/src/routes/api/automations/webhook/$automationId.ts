import { api } from "@kael/backend/convex/_generated/api";
import { hashWebhookSecret } from "@kael/shared/automation";
import { readUpTo } from "@kael/shared/read-up-to";
import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { ApiError, NO_STORE_HEADERS, runRoute } from "#/lib/api-route-server";
import { hintAutomationRun } from "#/lib/automation-server";
import { asServer } from "#/lib/autopilot-server";
import { allowClient, AUTOMATION_WEBHOOK_RATE_LIMITER, AUTOMATION_WEBHOOK_RETRY_AFTER_SECONDS } from "#/lib/client-rate-limit-server";
import { ConvexServer } from "#/lib/convex-server";

const MAX_BODY_BYTES = 64 * 1_024;
const BEARER = /^Bearer (\S{1,200})$/i;

const receive = Effect.fn("automationWebhook")(function* (request: Request, automationId: string) {
  if (!(yield* allowClient(AUTOMATION_WEBHOOK_RATE_LIMITER, request.headers.get("cf-connecting-ip") ?? undefined))) {
    return yield* new ApiError({
      status: 429, code: "RATE_LIMITED", message: "Too many webhook calls from this network. Try again in a minute.",
      retryAfter: AUTOMATION_WEBHOOK_RETRY_AFTER_SECONDS,
    });
  }
  const refused = new ApiError({ status: 401, code: "UNAUTHORIZED", message: "Unknown automation or wrong secret." });
  const secret = BEARER.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!secret) return yield* refused;
  const body = yield* Effect.promise(() => readUpTo(request, MAX_BODY_BYTES));
  if (body === undefined) {
    return yield* new ApiError({ status: 413, code: "PAYLOAD_TOO_LARGE", message: "Send at most 64 KB." });
  }
  const secretHash = yield* Effect.promise(() => hashWebhookSecret(secret));
  const context = new TextDecoder().decode(body).trim();
  const fired = yield* ConvexServer.use((convex) => convex.mutation(api.automations.fireWebhook, {
    automationId,
    secretHash,
    deliveryKey: request.headers.get("idempotency-key")?.trim() || crypto.randomUUID(),
    ...(context ? { context } : {}),
  })).pipe(asServer);
  if (!fired) return yield* refused;
  if (fired.status === "pending") yield* hintAutomationRun(fired);
  const reason = "reason" in fired ? fired.reason : undefined;
  return Response.json({ status: fired.status, ...(reason ? { reason } : {}) }, { status: 202, headers: NO_STORE_HEADERS });
});

export const Route = createFileRoute("/api/automations/webhook/$automationId")({
  server: {
    handlers: {
      POST: ({ request, params }) => runRoute(request, receive(request, params.automationId), {
        status: 500, code: "WEBHOOK_FAILED", message: "Could not handle the webhook call.",
      }),
    },
  },
});
