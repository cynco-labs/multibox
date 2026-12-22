import { createFileRoute } from "@tanstack/react-router";
import { api } from "@kael/backend/convex/_generated/api";
import { Effect, Option } from "effect";

import { ApiError, runRoute } from "#/lib/api-route-server";
import { githubAutomationEvent } from "#/lib/automation-events";
import { triggerGithubAutomations } from "#/lib/automation-trigger";
import {
  triggerAutopilotForBaseBranch,
  triggerAutopilotForCommit,
  triggerAutopilotForPullRequest,
  triggerMergedSandboxCleanup,
} from "#/lib/autopilot-trigger";
import { asServer } from "#/lib/autopilot-server";
import { ConvexServer } from "#/lib/convex-server";
import { githubWebhookTargets, readWebhookBody, verifyGithubWebhookSignature } from "#/lib/github-webhook";
import { triggerCall } from "#/lib/trigger-agent-run-server";
import { optionalEnv } from "#/lib/workos-client";

const receive = Effect.fn("githubWebhook")(function* (request: Request) {
  const secret = yield* optionalEnv("GITHUB_WEBHOOK_SECRET").pipe(Effect.orElseSucceed(Option.none<string>));
  if (Option.isNone(secret)) {
    return yield* new ApiError({ status: 503, code: "WEBHOOK_NOT_CONFIGURED", message: "Set GITHUB_WEBHOOK_SECRET." });
  }
  const body = yield* Effect.promise(() => readWebhookBody(request));
  if (body === undefined) {
    return yield* new ApiError({ status: 413, code: "PAYLOAD_TOO_LARGE", message: "The webhook payload is larger than GitHub sends." });
  }
  const signature = request.headers.get("x-hub-signature-256");
  if (!(yield* Effect.promise(() => verifyGithubWebhookSignature(secret.value, body, signature)))) {
    return yield* new ApiError({ status: 401, code: "INVALID_SIGNATURE", message: "Invalid webhook signature." });
  }
  const deliveryId = request.headers.get("x-github-delivery");
  const event = request.headers.get("x-github-event");
  if (!deliveryId || !event) {
    return yield* new ApiError({ status: 400, code: "INVALID_DELIVERY", message: "Missing GitHub delivery headers." });
  }
  const { source, pullRequests, commits, baseBranches, merged, stateChange } = githubWebhookTargets(event, body);
  if (source && (pullRequests.length > 0 || commits.length > 0 || baseBranches.length > 0 || merged)) {
    yield* ConvexServer.use((convex) => convex.mutation(api.rateLimits.consumeWebhook, { source })).pipe(asServer);
  }
  if (stateChange) {
    yield* ConvexServer.use((convex) => convex.mutation(api.threads.recordPullRequestState, stateChange)).pipe(
      asServer,
      Effect.catch((error) => Effect.logError("Could not record that a pull request closed or reopened", error)),
    );
  }
  yield* Effect.all([
    ...pullRequests.map((target) => triggerCall(() => triggerAutopilotForPullRequest(target, deliveryId))),
    ...commits.map((commit) => triggerCall(() => triggerAutopilotForCommit(commit, deliveryId))),
    ...baseBranches.map((base) => triggerCall(() => triggerAutopilotForBaseBranch(base, deliveryId))),
    ...(merged ? [triggerCall(() => triggerMergedSandboxCleanup(merged, deliveryId))] : []),
  ], { concurrency: "unbounded", discard: true });
  const automationEvent = githubAutomationEvent(event, body);
  if (automationEvent) {
    const automations = yield* ConvexServer.use((convex) => convex.query(api.automations.forGithubEvent, automationEvent.match)).pipe(asServer);
    if (automations.length > 0) yield* triggerCall(() => triggerGithubAutomations({ event: automationEvent, automations, deliveryId }));
  }
  return new Response(null, { status: 202 });
});

export const Route = createFileRoute("/api/github/webhook")({
  server: {
    handlers: {
      POST: ({ request }) => runRoute(request, receive(request), {
        status: 500,
        code: "WEBHOOK_FAILED",
        message: "Could not handle the GitHub webhook.",
      }),
    },
  },
});
