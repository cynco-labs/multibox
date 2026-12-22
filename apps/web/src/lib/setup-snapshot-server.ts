import "@tanstack/react-start/server-only";

import { cliRelease, installCli } from "@kael/agent";
import {
  keepSandboxAwake,
  projectRepositoryPath,
  runWorkspaceSetup,
  SANDBOX_HOME,
  Sandboxes,
  sandboxSession,
  shellQuote,
  writeSandboxEnvironment,
} from "@kael/agent/sandbox";
import { api } from "@kael/backend/convex/_generated/api";
import { kaelSandboxLabels } from "@kael/backend/convex/lib/sandboxIdentity";
import type { CliHarness } from "@kael/shared/agent-harnesses";
import { DEFAULT_SANDBOX_BACKEND, type SandboxBackendName } from "@kael/shared/sandbox-backends";
import { Clock, Effect } from "effect";

import { asServer } from "#/lib/autopilot-server";
import { ConvexServer } from "#/lib/convex-server";
import { projectRepositoryReadToken } from "#/lib/github-oauth-server";
import { openSandboxRepo } from "#/lib/sandbox-git-server";
import { setupScriptHash } from "#/lib/thread-checkout-server";

export interface SetupSnapshotRequest {
  readonly authorId: string;
  readonly organizationId?: string;
  readonly projectId: string;
  readonly baseBranch: string;
  readonly backend?: SandboxBackendName;
  readonly agents?: readonly CliHarness[];
}

export const buildSetupSnapshot = Effect.fn("buildSetupSnapshot")(function* (request: SetupSnapshotRequest) {
  const { agents = [] } = request;
  const convex = yield* ConvexServer;
  const sandboxes = yield* Sandboxes;
  const project = yield* convex.query(api.projects.get, { projectId: request.projectId });
  if (!project) return;

  const path = projectRepositoryPath(project);
  const parent = path.slice(0, path.lastIndexOf("/")) || SANDBOX_HOME;
  const token = yield* projectRepositoryReadToken(project);

  const built = yield* Effect.scoped(Effect.gen(function* () {
    const builder = yield* Effect.acquireRelease(
      sandboxes.create({ backend: request.backend ?? DEFAULT_SANDBOX_BACKEND, labels: kaelSandboxLabels(project.projectId) }),
      (sandbox) => sandboxes.delete(sandbox.id).pipe(
        Effect.catch((error) => Effect.logError("Could not delete the setup snapshot builder machine", error)),
      ),
    );
    yield* keepSandboxAwake(builder);
    const sandboxId = builder.id;
    const capturedAt = yield* Clock.currentTimeMillis;
    const session = sandboxSession(builder, path);
    if ((project.sandboxEnvironmentRevision ?? 0) > 0) {
      yield* convex.action(api.projectActions.installSandboxEnvironment, { projectId: project.projectId, sandboxId });
    }
    const repo = yield* openSandboxRepo({ sandboxId, path });
    yield* repo.withGitAuth(token, (env) => repo.git(
      `clone --branch ${shellQuote(request.baseBranch)} --single-branch -- ${shellQuote(project.cloneUrl)} ${shellQuote(path)}`,
      { cwd: parent, env, failureMessage: "Could not clone the repository onto the setup snapshot builder." },
    ));
    const setupHash = yield* setupScriptHash(repo, request.baseBranch);
    const setup = yield* runWorkspaceSetup(session);
    if (setup.status === "failed") {
      yield* Effect.logWarning("Workspace setup failed on the builder machine; not taking a setup snapshot", setup);
      return undefined;
    }
    yield* Effect.forEach(agents, (agent) => installCli(session, agent).pipe(
      Effect.catch((error) => Effect.logWarning("The setup snapshot goes without an agent that could not be installed", error)),
    ), { concurrency: "unbounded", discard: true });
    yield* writeSandboxEnvironment(session, {});
    const snapshotId = yield* sandboxes.snapshot(sandboxId, `multibox-${project.projectId}-${capturedAt.toString(36)}`);
    return { snapshotId, setupHash, createdAt: capturedAt, ...(agents.length > 0 ? { agents: agents.map(cliRelease) } : {}) };
  }));
  if (!built) return;

  const discarded = yield* ConvexServer.use((server) => server.mutation(api.projects.recordSetupSnapshot, {
    authorId: request.authorId,
    projectId: project.projectId,
    snapshot: built,
  })).pipe(
    asServer,
    Effect.catch((error) => Effect.logError("Could not record the setup snapshot; leaving it in place", error).pipe(Effect.as(null))),
  );
  if (discarded) {
    yield* sandboxes.deleteSnapshot(discarded.snapshotId).pipe(
      Effect.catch((error) => Effect.logWarning("Could not delete an unused setup snapshot", error)),
    );
  }
});
