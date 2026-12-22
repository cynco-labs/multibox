"use node";

import {
  projectRepositoryPath,
  SANDBOX_HOME,
  Sandboxes,
  sandboxSession,
  shellQuote,
  type SandboxError,
  writeSandboxEnvironment,
} from "@kael/agent/sandbox";
import type { SandboxBackendName } from "@kael/shared/sandbox-backends";
import { type Infer, v } from "convex/values";
import { Clock, Context, Effect, Layer, Schema } from "effect";

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { type ActionContext, runMutation, runQuery } from "./action";
import { ClientError, type ConvexFailure, errorMessage, thrownMessage } from "./errors";
import {
  connectProjectSandbox,
  runGit,
  type ProjectSandbox,
  type SandboxCommandFailed,
} from "./projectSandbox";
import { sandboxCommandText } from "./sandboxCommandOutput";
import { SandboxEnvironmentUpdates } from "./sandboxEnvironmentUpdates";
import { kaelSandboxLabels } from "./sandboxIdentity";
import { hasOwnMachine, machineOwnerId } from "./subagent";
import { requireThreadMachineAvailable, snapshotOn } from "./threadMachine";
import {
  assessWorktreeCleanup,
  awaitsForkedMachine,
  createThreadFeatureBranch,
  readyThreadWorktree,
  resolveThreadBaseBranch,
} from "./threadWorktree";

export interface ThreadWorkspaceResult {
  baseBranch: string;
  featureBranch: string;
  worktreePath: string;
  headSha: string;
  upstreamBranch?: string;
}

export const threadWorkspaceValidator = v.object({
  baseBranch: v.string(),
  featureBranch: v.string(),
  worktreePath: v.string(),
  headSha: v.string(),
  upstreamBranch: v.optional(v.string()),
});

export const threadMachineProvisionValidator = v.union(
  v.object({ status: v.literal("ready"), workspace: threadWorkspaceValidator }),
  v.object({ status: v.literal("provisioning") }),
  v.object({
    status: v.literal("claimed"),
    attemptId: v.string(),
    sandboxId: v.string(),
    worktreePath: v.string(),
    baseBranch: v.string(),
    featureBranch: v.string(),
  }),
);

export type ThreadMachineProvision = Infer<typeof threadMachineProvisionValidator>;

export class WorktreeSetupError extends Schema.TaggedError<WorktreeSetupError>()("WorktreeSetupError", {
  message: Schema.String,
}) {}

type ThreadKey = { authorId: string; projectId: string; threadId: string };


export type WorkspaceError = ClientError | ConvexFailure | SandboxError | SandboxCommandFailed | WorktreeSetupError;

const notReady = new ClientError({
  code: "THREAD_WORKSPACE_NOT_READY",
  message: "This thread's machine is not ready yet. Send a message to prepare it.",
});

export class ThreadWorkspaces extends Context.Service<ThreadWorkspaces, {
  provision(thread: ThreadKey): Effect.Effect<ThreadMachineProvision, WorkspaceError, ActionContext>;
  resolve(thread: ThreadKey): Effect.Effect<ThreadWorkspaceResult, WorkspaceError, ActionContext>;
  terminalDirectory(thread: ThreadKey): Effect.Effect<string, WorkspaceError, ActionContext>;
  cleanup(thread: ThreadKey): Effect.Effect<{ removed: boolean; branchPreserved: boolean }, WorkspaceError, ActionContext>;
  deleteMerged(thread: ThreadKey, merged: { sandboxId: string; headShas: readonly string[] }): Effect.Effect<void, WorkspaceError, ActionContext>;
}>()("@kael/backend/ThreadWorkspaces") {
  static readonly layer: Layer.Layer<ThreadWorkspaces, never, Sandboxes | SandboxEnvironmentUpdates> =
    Layer.effect(ThreadWorkspaces, Effect.gen(function* () {
    const sandboxes = yield* Sandboxes;
    const environment = yield* SandboxEnvironmentUpdates;
    const connect = (project: ProjectSandbox) =>
      connectProjectSandbox(project).pipe(Effect.provideService(Sandboxes, sandboxes));

    const worktreeContext = (thread: ThreadKey) => runQuery(internal.threads.getWorktreeContextInternal, thread);

    const repositoryPath = (project: Doc<"projects">) =>
      Effect.try({ try: () => projectRepositoryPath(project), catch: (cause) => new WorktreeSetupError({ message: errorMessage(cause) }) });

    const forkMachine = Effect.fnUntraced(function* (key: ThreadKey, thread: Doc<"threads">) {
      if (!awaitsForkedMachine(thread)) return null;
      const source = yield* runQuery(internal.threads.forkSourceMachineInternal, { authorId: key.authorId, threadId: key.threadId });
      if (!source) return null;
      const sandbox = yield* sandboxes.fork(source.sandboxId, { labels: kaelSandboxLabels(key.projectId), since: thread.createdAt }).pipe(
        Effect.catchReason("SandboxError", "SandboxNotFound", () => Effect.succeed(null)),
        Effect.catchReason("SandboxError", "SandboxRefused", (refused) =>
          Effect.logInfo("The parent machine can't be forked; the thread starts on a fresh machine", refused).pipe(Effect.as(null))),
      );
      if (!sandbox) return null;
      yield* writeSandboxEnvironment(sandboxSession(sandbox, SANDBOX_HOME), {}).pipe(
        Effect.onError(() => sandboxes.delete(sandbox.id).pipe(Effect.ignore)),
      );
      return sandbox;
    });

    const createMachine = Effect.fnUntraced(function* (project: Doc<"projects">, backend: SandboxBackendName) {
      const create = (snapshot?: string) =>
        sandboxes.create({ backend, snapshot, labels: kaelSandboxLabels(project.projectId) });
      const snapshot = snapshotOn(project, backend);
      const sandbox = snapshot
        ? yield* create(snapshot.snapshotId).pipe(Effect.catch((error) =>
          Effect.logWarning("Could not boot the thread machine from the setup snapshot; booting a fresh one", error).pipe(
            Effect.andThen(create()),
          )))
        : yield* create();
      return sandbox;
    });

    const syncEnvironment = (key: ThreadKey, machine: ProjectSandbox) =>
      Effect.flatMap(connect(machine), (session) =>
        environment.sync(key.authorId, { projectId: key.projectId, threadId: key.threadId }, session));

    const provision = Effect.fn("ThreadWorkspaces.provision")(function* (key: ThreadKey) {
      const { project, thread, sandboxBackend } = yield* worktreeContext(key);
      yield* requireThreadMachineAvailable(thread);
      if (!hasOwnMachine(thread)) {
        return yield* new ClientError({ code: "THREAD_WORKTREE_NOT_ENABLED" });
      }
      const ready = readyThreadWorktree(thread);
      if (ready) {
        if (thread.sandboxId) {
          yield* syncEnvironment(key, { sandboxId: thread.sandboxId });
        }
        return { status: "ready", workspace: ready } satisfies ThreadMachineProvision;
      }

      const worktreePath = yield* repositoryPath(project);
      const baseBranch = resolveThreadBaseBranch(thread, project);
      if (!baseBranch) return yield* new ClientError({ code: "THREAD_BASE_BRANCH_UNKNOWN" });
      const featureBranch = thread.featureBranch ?? thread.pullRequest?.branch ?? createThreadFeatureBranch(thread.title, thread.threadId);

      const attemptId = `machine:${(yield* Clock.currentTimeMillis).toString(36)}:${crypto.randomUUID()}`;
      const reservation = yield* runMutation(internal.threads.reserveWorktreeInternal, {
        authorId: key.authorId,
        threadId: key.threadId,
        baseBranch,
        featureBranch,
        attemptId,
      });
      if (reservation.ready) {
        const latest = yield* worktreeContext(key);
        const current = readyThreadWorktree(latest.thread);
        if (current && latest.thread.sandboxId) {
          yield* syncEnvironment(key, { sandboxId: latest.thread.sandboxId });
          return { status: "ready", workspace: current } satisfies ThreadMachineProvision;
        }
      }
      if (!reservation.acquired) return { status: "provisioning" } satisfies ThreadMachineProvision;

      return yield* Effect.gen(function* () {
        const session = reservation.sandboxId
          ? yield* connect({ sandboxId: reservation.sandboxId })
          : sandboxSession((yield* forkMachine(key, thread)) ?? (yield* createMachine(project, sandboxBackend)), SANDBOX_HOME);
        const machine = { sandboxId: reservation.sandboxId ?? session.sandbox.id };
        if (!reservation.sandboxId) {
          const discard = sandboxes.delete(machine.sandboxId).pipe(Effect.ignore);
          yield* runMutation(internal.threads.recordThreadMachineInternal, {
            authorId: key.authorId, threadId: key.threadId, attemptId, ...machine,
          }).pipe(
            Effect.tapError(() => discard),
            Effect.flatMap((recorded) => recorded ? Effect.void : discard.pipe(
              Effect.andThen(Effect.fail(new WorktreeSetupError({ message: "A newer provisioning attempt replaced this one." }))),
            )),
          );
        }
        yield* environment.sync(key.authorId, { projectId: key.projectId, threadId: key.threadId }, session);
        return machine;
      }).pipe(
        Effect.map((machine): ThreadMachineProvision => ({ status: "claimed", attemptId, ...machine, worktreePath, baseBranch, featureBranch })),
        Effect.catch((error) => {
          const message = thrownMessage(error);
          return runMutation(internal.threads.markWorktreeFailedInternal, {
            authorId: key.authorId,
            threadId: key.threadId,
            attemptId,
            error: message,
          }).pipe(
            Effect.catch((markError) => Effect.logWarning("Failed to mark the thread machine as failed", markError)),
            Effect.andThen(Effect.fail(new ClientError({ code: "THREAD_WORKTREE_PROVISION_FAILED", message }))),
          );
        }),
      );
    });

    const machineContext = Effect.fnUntraced(function* (key: ThreadKey) {
      const context = yield* worktreeContext(key);
      const ownerId = machineOwnerId(context.thread);
      return ownerId ? yield* worktreeContext({ ...key, threadId: ownerId }) : context;
    });

    const resolve = Effect.fn("ThreadWorkspaces.resolve")(function* (key: ThreadKey) {
      const { thread } = yield* machineContext(key);
      const ready = readyThreadWorktree(thread);
      if (!ready) return yield* notReady;
      return ready satisfies ThreadWorkspaceResult;
    });

    const terminalDirectory = Effect.fn("ThreadWorkspaces.terminalDirectory")(function* (key: ThreadKey) {
      const { thread } = yield* machineContext(key);
      const ready = readyThreadWorktree(thread);
      if (!ready || !thread.sandboxId) return yield* notReady;
      yield* syncEnvironment({ ...key, threadId: thread.threadId }, { sandboxId: thread.sandboxId });
      return ready.worktreePath;
    });

    const deleteMachine = Effect.fnUntraced(function* (
      key: ThreadKey,
      { project, thread }: { project: Doc<"projects">; thread: Doc<"threads"> },
      { finishedShas, keepStashes }: { finishedShas: readonly string[]; keepStashes: boolean },
    ) {
      const target = thread.sandboxId ? { sandboxId: thread.sandboxId } : undefined;
      const claim = { threadId: key.threadId, sandboxId: thread.sandboxId, attemptId: crypto.randomUUID() };
      if (!(yield* runMutation(internal.threads.claimThreadMachineDeletionInternal, { ...claim, worktreeStatus: thread.worktreeStatus }))) {
        return yield* new ClientError({ code: "THREAD_MACHINE_UNAVAILABLE", message: "The thread machine is busy. Try again shortly." });
      }
      const release = runMutation(internal.threads.releaseThreadMachineDeletionInternal, claim).pipe(Effect.ignore);
      if (target) {
        yield* Effect.gen(function* () {
          if (thread.worktreeStatus !== "ready") return;
          const repository = shellQuote(yield* repositoryPath(project));
          const workWouldBeLost = yield* Effect.gen(function* () {
            const session = yield* connect(target);
            const status = sandboxCommandText(yield* runGit(session, `git -C ${repository} status --porcelain`));
            if (!assessWorktreeCleanup(status).canRemoveWorktree) return true;
            const commits = [
              "HEAD --branches",
              ...(keepStashes ? ["--glob='refs/stas[h]'"] : []),
              "--not --remotes --ignore-missing",
              ...finishedShas.map(shellQuote),
            ].join(" ");
            const unpushed = yield* runGit(session, `git -C ${repository} rev-list --count ${commits}`);
            return sandboxCommandText(unpushed) !== "0";
          }).pipe(Effect.catchReason("SandboxError", "SandboxNotFound", () => Effect.succeed(false)));
          if (workWouldBeLost) {
            return yield* new ClientError({
              code: "THREAD_WORKTREE_DIRTY",
              message: "This thread's machine has uncommitted or unpushed changes. Commit and push the work you want to keep, then delete the thread.",
            });
          }
        }).pipe(Effect.tapError(() => release));
        yield* sandboxes.delete(target.sandboxId).pipe(Effect.tapError(() => release));
      }
      return claim.attemptId;
    });

    const cleanup = Effect.fn("ThreadWorkspaces.cleanup")(function* (key: ThreadKey) {
      const context = yield* worktreeContext(key);
      if (!hasOwnMachine(context.thread)) return { removed: false, branchPreserved: true };
      const finishedShas = yield* runQuery(internal.threads.finishedHeadsInternal, { threadId: key.threadId });
      yield* deleteMachine(key, context, { finishedShas, keepStashes: false });
      yield* runMutation(internal.threads.markWorktreeCleanedInternal, { authorId: key.authorId, threadId: key.threadId });
      return { removed: true, branchPreserved: false };
    });

    const deleteMerged = Effect.fn("ThreadWorkspaces.deleteMerged")(function* (
      key: ThreadKey,
      { sandboxId, headShas }: { sandboxId: string; headShas: readonly string[] },
    ) {
      const context = yield* worktreeContext(key);
      const { thread } = context;
      if (!hasOwnMachine(thread) || thread.sandboxId !== sandboxId || thread.worktreeStatus !== "ready") return;
      const attemptId = yield* deleteMachine(key, context, { finishedShas: headShas, keepStashes: true });
      yield* runMutation(internal.threads.markThreadMachineDeletedInternal, { threadId: key.threadId, sandboxId, attemptId });
    });

    return ThreadWorkspaces.of({ provision, resolve, terminalDirectory, cleanup, deleteMerged });
  }));
}
