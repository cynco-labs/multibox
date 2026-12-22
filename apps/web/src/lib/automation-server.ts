import "@tanstack/react-start/server-only";

import { api } from "@kael/backend/convex/_generated/api";
import { AUTOMATION_RUN_STALE, automationRunMetadata, MAX_AUTOMATION_ATTEMPTS } from "@kael/shared/automation";
import { Cause, Effect } from "effect";

import { automationText } from "#/lib/automation-text";
import {
  type AutomationRunOwner,
  type GithubAutomationMatch,
  type GithubAutomations,
  triggerAutomationRun,
} from "#/lib/automation-trigger";
import { asOwner, asServer } from "#/lib/autopilot-server";
import { ConvexServer } from "#/lib/convex-server";
import { GithubApi } from "#/lib/github-api";
import { GithubAccount, GithubApp } from "#/lib/github-oauth-server";
import { failureMessage } from "#/lib/pilot-server";
import { wakeThread } from "#/lib/thread-wake-server";
import { WorkOSSession } from "#/lib/workos-session";

const COULD_NOT_START = "The thread could not start. Check its model connection and its machine.";

export const hintAutomationRun = (owner: AutomationRunOwner) => Effect.tryPromise(() => triggerAutomationRun(owner)).pipe(
  Effect.catch((error) => Effect.logError("Could not hand over an automation run; the sweep will pick it up", error)),
);

export const runAutomation = Effect.fn("runAutomation")(function* (owner: AutomationRunOwner) {
  const convex = yield* ConvexServer;
  const { runId } = owner;
  const run = yield* convex.mutation(api.automations.prepareRun, { runId });
  if (!run) return;
  const { attempts, context } = run;
  const woken = yield* wakeThread({
    name: "automation",
    projectId: run.projectId,
    threadId: run.threadId,
    text: automationText({ ...run, runId }),
    metadata: automationRunMetadata({ ...run, runId }),
    staleCode: AUTOMATION_RUN_STALE,
    undo: (messageId, failure) => convex.mutation(api.automations.failRun, {
      runId, messageId, attempts, reason: failureMessage(failure, COULD_NOT_START), ...(context ? { context } : {}),
    }),
    retry: attempts + 1 < MAX_AUTOMATION_ATTEMPTS ? () => Promise.resolve() : undefined,
    failure: `The automation ${run.name} could not start a turn`,
  });
  if (woken === "skipped") yield* convex.mutation(api.automations.postponeRun, { runId });
}, (effect, owner) => effect.pipe(asOwner(owner)));

const repositoryCoordinates = (repository: string) => {
  const [owner = "", repo = ""] = repository.split("/");
  return { owner, repo };
};

const actorCanPush = Effect.fn("automation.actorCanPush")(function* (repository: string, actor: string) {
  const { owner, repo } = repositoryCoordinates(repository);
  const token = yield* GithubApp.use((app) => app.pullRequestReadToken(repository));
  return yield* GithubApi.use((github) => github.requireWriteAccess(token, owner, repo, actor)).pipe(
    Effect.as(true),
    Effect.catchTag("GithubConnectionError", () => Effect.succeed(false)),
  );
});

const ownerAccessProblem = Effect.fn("automation.ownerAccessProblem")(function* (repository: string) {
  const { owner, repo } = repositoryCoordinates(repository);
  const github = yield* GithubApi;
  const auth = yield* WorkOSSession.use((session) => session.requireAuth);
  return yield* Effect.gen(function* () {
    const token = yield* GithubAccount.use((account) => account.oauthToken(auth.user.id));
    const { username } = yield* github.userIdentity(auth.user, token);
    yield* github.requireWriteAccess(token, owner, repo, username);
    return undefined;
  }).pipe(Effect.catchTag("GithubConnectionError", ({ message }) => Effect.succeed(message)));
});

export const runGithubAutomations = Effect.fn("runGithubAutomations")(function* ({ event, automations, deliveryId }: GithubAutomations) {
  const { match: { repository }, actor, summary, context } = event;
  const trusted = automations.some(({ ownThread }) => !ownThread) && (yield* actorCanPush(repository, actor));
  const fire = Effect.fnUntraced(function* (automation: GithubAutomationMatch) {
    const problem = !automation.ownThread && trusted ? yield* ownerAccessProblem(repository).pipe(asOwner(automation)) : undefined;
    const outcome = automation.ownThread
      ? { status: "skipped" as const, reason: "The branch belongs to a thread that an automation started." }
      : !trusted
        ? { status: "skipped" as const, reason: "Whoever caused the event could not be confirmed to have write access to the repository." }
        : problem === undefined ? undefined : { status: "failed" as const, reason: problem };
    const fired = yield* ConvexServer.use((convex) => convex.mutation(api.automations.fireGithub, {
      automationId: automation.automationId,
      deliveryId,
      summary,
      ...(outcome ? { outcome } : { context }),
    })).pipe(asServer);
    if (fired?.status === "pending") yield* hintAutomationRun(fired);
  });
  const results = yield* Effect.forEach(automations, (automation) => Effect.result(fire(automation)), { concurrency: 5 });
  for (const result of results) if (result._tag === "Failure") return yield* Effect.fail(result.failure);
});

export const sweepAutomations = Effect.fn("sweepAutomations")(function* () {
  const runs = yield* ConvexServer.use((convex) => convex.mutation(api.automations.sweep, {}));
  yield* Effect.forEach(runs, (run) => hintAutomationRun(run).pipe(
    Effect.catchCause((cause) => Cause.hasInterruptsOnly(cause)
      ? Effect.failCause(cause)
      : Effect.logError("Could not sweep an automation run", Cause.squash(cause))),
  ), { concurrency: 10, discard: true });
}, (effect) => effect.pipe(asServer));
