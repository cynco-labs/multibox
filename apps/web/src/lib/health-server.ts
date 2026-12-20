import "@tanstack/react-start/server-only";

import { api } from "@multibox/backend/convex/_generated/api";
import { RUN_OUTCOME_WINDOW_MS, type RunOutcomeSummary } from "@multibox/backend/convex/lib/runOutcomes";
import { Duration, Effect, Option, Predicate, Schema } from "effect";
import { HttpClient } from "effect/http";

import { asServer } from "#/lib/autopilot-server";
import { ConvexServer } from "#/lib/convex-server";
import { optionalEnv } from "#/lib/workos-client";

export const RUN_FAILURE_ALERT = { failedRuns: 5, failedThreads: 3, failedShare: 0.5 };

const SITE_TIMEOUT = Duration.seconds(10);

export class HealthCheckFailed extends Schema.TaggedError<HealthCheckFailed>()("HealthCheckFailed", {
  message: Schema.String,
}) {}

export function runFailureAlert(runs: RunOutcomeSummary): string | undefined {
  const finished = runs.succeeded + runs.failed + runs.cancelled;
  const { failedRuns, failedThreads, failedShare } = RUN_FAILURE_ALERT;
  if (runs.failed < failedRuns || runs.failedThreads < failedThreads || runs.failed < finished * failedShare) return undefined;
  const minutes = Duration.toMinutes(RUN_OUTCOME_WINDOW_MS);
  return `${runs.failed} of ${finished} agent runs that finished in the last ${minutes} minutes failed, on ${runs.failedThreads} threads `
    + `(${runs.succeeded} succeeded, ${runs.cancelled} cancelled).`;
}

const siteProblem = Effect.fn("health.siteProblem")(function* (webUrl: string) {
  const url = `${webUrl.replace(/\/+$/, "")}/`;
  return yield* HttpClient.get(url).pipe(
    Effect.timeout(SITE_TIMEOUT),
    Effect.map((response) => response.status === 200 ? undefined : `${url} answered ${response.status}, expected 200.`),
    Effect.catch((error) => Effect.succeed(`${url} did not answer: ${error.message}`)),
  );
});

export const checkHealth = Effect.fn("checkHealth")(function* () {
  const webUrl = yield* optionalEnv("MULTIBOX_WEB_URL");
  const [site, runs] = yield* Effect.all([
    Option.match(webUrl, { onNone: () => Effect.succeed(undefined), onSome: siteProblem }),
    ConvexServer.use((convex) => convex.query(api.runOutcomes.recent, {})).pipe(asServer),
  ], { concurrency: "unbounded" });
  const problems = [site, runFailureAlert(runs)].filter(Predicate.isNotUndefined);
  if (problems.length > 0) return yield* new HealthCheckFailed({ message: problems.join(" ") });
  return { site: Option.isSome(webUrl) ? "up" as const : "not checked" as const, runs };
});
