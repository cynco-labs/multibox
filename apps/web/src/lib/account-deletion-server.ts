import "@tanstack/react-start/server-only";

import { api } from "@kael/backend/convex/_generated/api";
import { getAuthkit } from "@workos/authkit-tanstack-react-start";
import { Cause, Duration, Effect } from "effect";

import { forgetChatGPTDevice } from "#/lib/chatgpt-device-server";
import { disconnectChatGPT, forgetChatGPTSignIn } from "#/lib/chatgpt-server";
import { ConvexServer } from "#/lib/convex-server";
import { disconnectGithubAppUser, forgetGithubAppUser } from "#/lib/github-app-user-server";
import { forgetHarnessKeys } from "#/lib/harness-keys-server";
import { forgetMcpServers } from "#/lib/mcp-store-server";
import { projectRunTag } from "#/lib/trigger-agent-contract";
import { TriggerRuns } from "#/lib/trigger-agent-run-server";
import { WorkOSClient } from "#/lib/workos-client";
import { type WorkOSAuth, WorkOSSession } from "#/lib/workos-session";

const STEP_TIMEOUT = Duration.seconds(20);
const MACHINES_TIMEOUT = Duration.seconds(90);
const CONCURRENCY = 4;

const bestEffort = (step: string, duration: Duration.Duration) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> => self.pipe(
    Effect.timeoutOrElse({ duration, orElse: () => Effect.logWarning(`Account deletion gave up waiting to ${step}`) }),
    Effect.asVoid,
    Effect.catchCause((cause) => Cause.hasInterruptsOnly(cause)
      ? Effect.interrupt
      : Effect.logWarning(`Account deletion could not ${step}`, Cause.squash(cause))),
  );

const cancelAgentRuns = Effect.gen(function* () {
  const projects = yield* ConvexServer.use((convex) => convex.query(api.projects.list, {}));
  yield* Effect.forEach(projects, ({ projectId }) => TriggerRuns.use((runs) => Effect.flatMap(
    runs.listActive(projectRunTag(projectId)),
    (runIds) => Effect.forEach(runIds, (runId) => runs.cancel(runId), { discard: true }),
  )).pipe(bestEffort(`cancel the agent runs of project ${projectId}`, STEP_TIMEOUT)), { concurrency: CONCURRENCY, discard: true });
});

const releaseMachines = Effect.gen(function* () {
  const { machines, failed } = yield* ConvexServer.use((convex) => convex.actingAction(api.accountDeletionActions.releaseMachines, {}));
  if (failed > 0) yield* Effect.logWarning(`Account deletion left ${failed} of ${machines} machines and snapshots in place`);
});

const forgetSecrets = (auth: WorkOSAuth) => Effect.all([
  forgetGithubAppUser(auth.user.id),
  forgetHarnessKeys(auth.user.id),
  forgetChatGPTSignIn(auth),
  forgetChatGPTDevice(auth),
  forgetMcpServers(auth.user.id),
], { concurrency: "unbounded", discard: true });

export const deleteAccount = Effect.fn("deleteAccount")(function* (auth: WorkOSAuth) {
  const userId = auth.user.id;
  yield* cancelAgentRuns.pipe(bestEffort("cancel agent runs", STEP_TIMEOUT));
  yield* releaseMachines.pipe(bestEffort("delete machines", MACHINES_TIMEOUT));
  yield* disconnectGithubAppUser(userId, "grant").pipe(bestEffort("revoke the GitHub grant", STEP_TIMEOUT));
  yield* disconnectChatGPT(userId).pipe(bestEffort("revoke the ChatGPT sign-in", STEP_TIMEOUT));
  yield* forgetSecrets(auth);
  yield* ConvexServer.use((convex) => convex.actingMutation(api.accountDeletion.start, {}));
  yield* WorkOSClient.use((client) => client.use((workos) => workos.userManagement.deleteUser(userId))).pipe(
    Effect.catchIf((error) => error.status === 404, () => Effect.void),
  );
  yield* WorkOSSession.use((session) => session.invalidateBearer(auth.accessToken));
}, (effect, auth) => Effect.annotateLogs(effect, { userId: auth.user.id }));

export const sessionClearingCookies = Effect.tryPromise(async () => {
  const authkit = await getAuthkit();
  const { response, headers } = await authkit.clearSession(new Response());
  const bagged = Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() === "set-cookie").flatMap(([, value]) => value);
  return [...(response?.headers.getSetCookie() ?? []), ...bagged];
}).pipe(Effect.catch((error) => Effect.as(Effect.logWarning("Could not clear the deleted account's session cookie", error), [])));
