import { Effect } from "effect";
import { describe, expect, it, vi } from "vite-plus/test";

import { hashAgentPersistenceToken } from "./lib/agentPersistence";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";
import { SETUP_SNAPSHOT_MAX_AGE_MS, type SetupSnapshot, setupSnapshotStale } from "./lib/threadMachine";
import { getDesktopSandboxInternal, recordSetupSnapshot, touchSandboxForPreviewInternal, updateSandboxRuntimeStatusInternal } from "./projects";
import {
  beginGitMutation,
  claimIdleThreadMachineDeletionInternal,
  claimThreadMachineDeletionInternal,
  completeThreadMachineSetup,
  deferIdleThreadMachineDeletionInternal,
  deleteMergedPullRequestMachines,
  isMergedMachineUnusedInternal,
  listIdleThreadMachinesInternal,
  markThreadMachineDeletedInternal,
  recordThreadMachineInternal,
  releaseThreadMachineDeletionInternal,
  reserveThreadSandbox,
  reserveWorktreeInternal,
  touchThreadMachineInternal,
} from "./threads";

const DAY_MS = 24 * 60 * 60_000;
const THREAD_MACHINE_IDLE_DELETE_MS = 30 * DAY_MS;

const project = { projectId: "project-1", authorId: "owner", repoFullName: "acme/app", sandboxStatus: "ready", sandboxId: "base-1", repoName: "app" };
const machineThread = {
  threadId: "thread-1", projectId: "project-1", authorId: "owner",
  sandboxId: "machine-1", sandboxRuntimeStatus: "stopped", worktreeStatus: "ready",
} as const;

async function context(
  threads: Array<Record<string, unknown>> = [machineThread],
  userSettings: Array<Record<string, unknown>> = [],
  projectFields: Record<string, unknown> = {},
) {
  const tokenHash = await Effect.runPromise(hashAgentPersistenceToken("token"));
  const { db, rows } = fakeDb({
    projects: [{ ...project, sandboxRuntimeStatus: "stopped", ...projectFields }],
    threads,
    userSettings,
    messages: [{
      threadId: "thread-1", projectId: "project-1", authorId: "owner", messageId: "assistant-1",
      role: "assistant", agentPersistenceTokenHash: tokenHash,
    }],
  });
  const ctx = { db, auth: { getUserIdentity: async () => ({ subject: "owner" }) } };
  return { ctx, project: () => rows("projects")[0]!, thread: (index = 0) => rows("threads")[index]! };
}

describe("thread machine resolution", () => {
  it("points desktop, terminal, recording and status lookups at the thread machine, never the project's", async () => {
    const { ctx, thread } = await context([
      machineThread,
      { ...machineThread, threadId: "thread-2", sandboxId: undefined, worktreeStatus: "pending" },
      { ...machineThread, threadId: "side-1", parentThreadId: "thread-1", sandboxId: undefined, worktreeStatus: undefined },
    ]);
    const lookup = (threadId: string) => handlerOf(getDesktopSandboxInternal)(ctx, { authorId: "owner", projectId: "project-1", threadId });
    expect(await lookup("thread-1")).toMatchObject({ sandboxId: "machine-1", sandboxRuntimeStatus: "stopped" });
    expect(await lookup("side-1")).toMatchObject({ sandboxId: "machine-1" });
    await expect(lookup("thread-2")).rejects.toMatchObject({ data: { code: "THREAD_MACHINE_NOT_READY" } });

    await handlerOf(updateSandboxRuntimeStatusInternal)(ctx, {
      authorId: "owner", projectId: "project-1", threadId: "side-1", sandboxRuntimeStatus: "started",
    });
    expect(thread(0)).toMatchObject({ sandboxRuntimeStatus: "started" });
    expect(thread(2)).toMatchObject({ sandboxRuntimeStatus: "stopped" });
  });
});

describe("thread machine setup", () => {
  const preparing = { ...machineThread, sandboxId: undefined, worktreeStatus: "provisioning", worktreeProvisionAttemptId: "current" } as const;

  it("does not reclaim a thread another request already made ready", async () => {
    const { ctx, thread } = await context([{ ...machineThread, baseBranch: "main", featureBranch: "x", worktreePath: "/home/app", headSha: "abc" }]);
    const reservation = await handlerOf(reserveWorktreeInternal)(ctx, {
      authorId: "owner", threadId: "thread-1", baseBranch: "main", featureBranch: "x", attemptId: "late",
    });
    expect(reservation).toEqual({ acquired: false, ready: true });
    expect(thread()).toMatchObject({ worktreeStatus: "ready" });
  });

  it("records the booted machine only for the current attempt", async () => {
    const { ctx, thread } = await context([preparing]);
    const args = { authorId: "owner", threadId: "thread-1", attemptId: "current", sandboxId: "new" } as const;
    expect(await handlerOf(recordThreadMachineInternal)(ctx, { ...args, attemptId: "old" })).toBe(false);
    expect(await handlerOf(recordThreadMachineInternal)(ctx, args)).toBe(true);
    expect(thread()).toMatchObject({ sandboxId: "new", sandboxLastActiveAt: expect.any(Number), worktreeStatus: "provisioning" });
  });

  it("marks the checkout ready only for the attempt and machine that prepared it", async () => {
    const { ctx, thread } = await context([{ ...preparing, sandboxId: "machine-1" }]);
    const args = { threadId: "thread-1", attemptId: "current", sandboxId: "machine-1", worktreePath: "/home/app", featureBranch: "x", headSha: "def456" };
    expect(await handlerOf(completeThreadMachineSetup)(ctx, { ...args, attemptId: "old" })).toEqual({ status: "replaced" });
    expect(await handlerOf(completeThreadMachineSetup)(ctx, { ...args, sandboxId: "other" })).toEqual({ status: "replaced" });
    expect(thread()).toMatchObject({ worktreeStatus: "provisioning" });
    expect(await handlerOf(completeThreadMachineSetup)(ctx, args)).toEqual({ status: "ready" });
    expect(thread()).toMatchObject({ worktreeStatus: "ready", worktreePath: "/home/app", headSha: "def456", worktreeProvisionAttemptId: undefined });
  });
});

describe("setup snapshots", () => {
  const snapshot = (snapshotId: string, createdAt: number): SetupSnapshot => ({ snapshotId, setupHash: "h", createdAt });

  it("keeps the newest snapshot and hands back the one to delete", async () => {
    const { ctx, project } = await context();
    const server = { ...ctx, auth: { getUserIdentity: async () => ({ issuer: MULTIBOX_SERVER_ISSUER, subject: MULTIBOX_SERVER_SUBJECT }) } };
    const record = (value: SetupSnapshot) =>
      handlerOf(recordSetupSnapshot)(server, { authorId: "owner", projectId: "project-1", snapshot: value });
    await expect(handlerOf(recordSetupSnapshot)(ctx, { authorId: "owner", projectId: "project-1", snapshot: snapshot("mine", 5) }))
      .rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    expect(await record(snapshot("first", 10))).toBeNull();
    expect(await record(snapshot("second", 20))).toEqual(snapshot("first", 10));
    expect(await record(snapshot("second", 20))).toBeNull();
    expect(await record(snapshot("late", 15))).toEqual(snapshot("late", 15));
    expect(project().setupSnapshots).toEqual([snapshot("second", 20)]);

    expect(await record({ ...snapshot("e2b:first", 5), agents: ["codex-1"] })).toBeNull();
    expect(await record(snapshot("third", 30))).toEqual(snapshot("second", 20));
    expect(project().setupSnapshots).toEqual([{ ...snapshot("e2b:first", 5), agents: ["codex-1"] }, snapshot("third", 30)]);
  });

  it("replaces the single snapshot older projects stored", async () => {
    const { ctx, project } = await context(undefined, undefined, { setupSnapshot: { ...snapshot("old", 1), baseBranch: "main" } });
    const server = { ...ctx, auth: { getUserIdentity: async () => ({ issuer: MULTIBOX_SERVER_ISSUER, subject: MULTIBOX_SERVER_SUBJECT }) } };
    const record = (value: SetupSnapshot) =>
      handlerOf(recordSetupSnapshot)(server, { authorId: "owner", projectId: "project-1", snapshot: value });
    expect(await record(snapshot("e2b:new", 2))).toBeNull();
    expect(project()).toMatchObject({ setupSnapshot: undefined, setupSnapshots: [snapshot("old", 1), snapshot("e2b:new", 2)] });
    expect(await record(snapshot("new", 3))).toEqual(snapshot("old", 1));
  });

  it("is out of date once setup changes, a week passes, or it lacks the thread's agent", () => {
    const saved = { ...snapshot("s", 0), agents: ["codex-1"] };
    const wanted = { setupHash: "h", agents: ["codex-1"] };
    expect(setupSnapshotStale(saved, wanted, 1)).toBe(false);
    expect(setupSnapshotStale(saved, { ...wanted, agents: [] }, 1)).toBe(false);
    expect(setupSnapshotStale(undefined, wanted, 1)).toBe(true);
    expect(setupSnapshotStale(saved, { ...wanted, setupHash: "other" }, 1)).toBe(true);
    expect(setupSnapshotStale(saved, { ...wanted, agents: ["codex-2"] }, 1)).toBe(true);
    expect(setupSnapshotStale(saved, wanted, SETUP_SNAPSHOT_MAX_AGE_MS + 1)).toBe(true);
  });
});

describe("thread machine state", () => {
  it("lists machines asleep for 30 days and forgets a deleted one so the next turn recreates it", async () => {
    const old = Date.now() - THREAD_MACHINE_IDLE_DELETE_MS - 1;
    const { ctx, thread } = await context([
      { ...machineThread, sandboxLastActiveAt: old },
      { ...machineThread, threadId: "thread-2", sandboxId: "machine-2", sandboxLastActiveAt: Date.now() },
    ]);
    const idle = await handlerOf(listIdleThreadMachinesInternal)(ctx, { now: Date.now(), limit: 10 });
    expect(idle).toEqual([{
      authorId: "owner", projectId: "project-1", threadId: "thread-1", sandboxId: "machine-1", idleSince: expect.any(Number),
    }]);

    expect(await handlerOf(markThreadMachineDeletedInternal)(ctx, { threadId: "thread-1", sandboxId: "machine-1" })).toBe(true);
    expect(thread()).toMatchObject({ sandboxId: undefined, sandboxLastActiveAt: undefined, worktreeStatus: "pending" });
    expect(await handlerOf(listIdleThreadMachinesInternal)(ctx, { now: Date.now() + THREAD_MACHINE_IDLE_DELETE_MS + 1, limit: 10 })).toHaveLength(1);
  });

  it("deletes each person's machines after the number of days they chose, most overdue first", async () => {
    const now = Date.now();
    const asleep = (authorId: string, days: number) => ({
      ...machineThread, threadId: `${authorId}-${days}`, authorId, sandboxId: `${authorId}-${days}`, sandboxLastActiveAt: now - days * DAY_MS - 1,
    });
    const { ctx } = await context(
      [asleep("week", 6), asleep("week", 10), asleep("week", 40), asleep("fortnight", 8), asleep("fortnight", 16), asleep("owner", 15), asleep("owner", 31)],
      [{ authorId: "week", sandboxRetentionDays: 7 }, { authorId: "fortnight", sandboxRetentionDays: 14 }],
    );
    const list = (limit: number) => handlerOf(listIdleThreadMachinesInternal)(ctx, { now, limit });
    const expected = [["week-40", 7], ["week-10", 7], ["fortnight-16", 14], ["owner-31", 30]] as const;
    expect(await list(10)).toMatchObject(expected.map(([threadId, days]) => ({ threadId, idleSince: now - days * DAY_MS })));
    expect(await list(1)).toMatchObject([{ threadId: "week-40" }]);
  });

  it("does not move a thread up the sidebar when its machine is deleted", async () => {
    const { ctx, thread } = await context([{ ...machineThread, updatedAt: 5 }]);
    await handlerOf(markThreadMachineDeletedInternal)(ctx, { threadId: "thread-1", sandboxId: "machine-1" });
    expect(thread()).toMatchObject({ sandboxId: undefined, updatedAt: 5 });
  });

  it("does not delete an idle machine that woke up after the cron listed it", async () => {
    const idleSince = Date.now() - THREAD_MACHINE_IDLE_DELETE_MS;
    const { ctx, thread } = await context([{ ...machineThread, sandboxLastActiveAt: idleSince - 1 }]);
    await handlerOf(touchThreadMachineInternal)(ctx, { threadId: "thread-1", sandboxId: "machine-1" });
    expect(await handlerOf(claimIdleThreadMachineDeletionInternal)(ctx, { threadId: "thread-1", sandboxId: "machine-1", idleSince, attemptId: "cleanup-1" })).toBe(false);
    expect(thread()).toMatchObject({ sandboxId: "machine-1" });
  });

  it("does not delete an idle machine whose thread just queued a turn", async () => {
    const idleSince = Date.now() - THREAD_MACHINE_IDLE_DELETE_MS;
    const queued = { status: "queued", assistantMessageId: "reply", expiresAt: Date.now() + 60_000 };
    const { ctx, thread } = await context([{ ...machineThread, sandboxLastActiveAt: idleSince - 1, run: queued }]);
    expect(await handlerOf(claimIdleThreadMachineDeletionInternal)(ctx, { threadId: "thread-1", sandboxId: "machine-1", idleSince, attemptId: "cleanup-1" })).toBe(false);
    expect(thread()).toMatchObject({ sandboxId: "machine-1" });
    expect(thread().sandboxDeletionClaim).toBeUndefined();
  });

  it("keeps an idle machine discoverable until provider deletion succeeds", async () => {
    const idleSince = Date.now() - THREAD_MACHINE_IDLE_DELETE_MS;
    const { ctx, thread } = await context([{ ...machineThread, sandboxLastActiveAt: idleSince - 1 }]);
    const machine = { threadId: "thread-1", sandboxId: "machine-1" };
    const claim = handlerOf(claimIdleThreadMachineDeletionInternal);
    const first = { ...machine, attemptId: "cleanup-1" };
    const retry = { ...machine, attemptId: "cleanup-2" };
    expect(await claim(ctx, { ...first, idleSince })).toBe(true);
    expect(thread()).toMatchObject({ sandboxId: "machine-1", sandboxLastActiveAt: idleSince - 1 });
    expect(await handlerOf(listIdleThreadMachinesInternal)(ctx, { now: idleSince + THREAD_MACHINE_IDLE_DELETE_MS, limit: 1 })).toHaveLength(1);
    expect(await claim(ctx, { ...retry, idleSince })).toBe(false);
    expect(await handlerOf(touchThreadMachineInternal)(ctx, machine)).toBe(false);
    await expect(handlerOf(reserveThreadSandbox)(ctx, machine)).rejects.toMatchObject({ data: { code: "THREAD_MACHINE_DELETING" } });

    await handlerOf(deferIdleThreadMachineDeletionInternal)(ctx, { ...first, idleSince, activeAt: idleSince - 1 });
    expect(thread()).toMatchObject({ sandboxId: "machine-1", sandboxDeletionClaim: undefined });
    expect(await claim(ctx, { ...retry, idleSince })).toBe(true);
    expect(await handlerOf(markThreadMachineDeletedInternal)(ctx, first)).toBe(false);
    expect(await handlerOf(markThreadMachineDeletedInternal)(ctx, retry)).toBe(true);
    expect(thread()).toMatchObject({ sandboxId: undefined, sandboxLastActiveAt: undefined, worktreeStatus: "pending" });
  });

  it("holds off idle deletion when a preview or a Git action reserves the thread machine", async () => {
    const idleSince = Date.now() - THREAD_MACHINE_IDLE_DELETE_MS;
    const machine = { threadId: "thread-1", sandboxId: "machine-1" };
    for (const surface of ["desktop", "terminal", "recording", "git"]) {
      const { ctx } = await context([{ ...machineThread, sandboxLastActiveAt: idleSince - 1 }]);
      if (surface === "git") await handlerOf(reserveThreadSandbox)(ctx, machine);
      else await handlerOf(touchSandboxForPreviewInternal)(ctx, {
        authorId: "owner", projectId: "project-1", threadId: "thread-1",
      });
      expect(await handlerOf(claimIdleThreadMachineDeletionInternal)(ctx, { ...machine, idleSince, attemptId: "cleanup" })).toBe(false);
    }
  });

  it("never deletes a machine while a turn, a Git operation or a checkout uses it, and lets a refused deletion go", async () => {
    const machine = { threadId: "thread-1", sandboxId: "machine-1", attemptId: "delete-1" };
    for (const busy of [
      { run: { status: "running", runId: "run-1", assistantMessageId: "reply" } },
      { run: { status: "queued", assistantMessageId: "queued", expiresAt: Date.now() + 60_000 } },
      { gitLease: { operationId: "git-1", action: "commit", startedAt: Date.now() } },
      { worktreeStatus: "provisioning", worktreeProvisionAttemptId: "attempt", worktreeUpdatedAt: Date.now() },
    ]) {
      const row = { ...machineThread, ...busy };
      const { ctx } = await context([row]);
      expect(await handlerOf(claimThreadMachineDeletionInternal)(ctx, { ...machine, worktreeStatus: row.worktreeStatus })).toBe(false);
    }

    const { ctx, thread } = await context();
    expect(await handlerOf(claimThreadMachineDeletionInternal)(ctx, { ...machine, worktreeStatus: "provisioning" })).toBe(false);
    expect(await handlerOf(claimThreadMachineDeletionInternal)(ctx, { ...machine, worktreeStatus: "ready" })).toBe(true);
    await expect(handlerOf(reserveThreadSandbox)(ctx, machine)).rejects.toMatchObject({ data: { code: "THREAD_MACHINE_DELETING" } });
    await handlerOf(releaseThreadMachineDeletionInternal)(ctx, machine);
    expect(thread()).toMatchObject({ sandboxId: "machine-1", sandboxDeletionClaim: undefined });
  });

  it("keeps a machine from being bound or a Git operation from starting while a delete holds the thread", async () => {
    const pending = { ...machineThread, sandboxId: undefined, worktreeStatus: "provisioning", worktreeProvisionAttemptId: "a", worktreeUpdatedAt: 0 };
    const { ctx } = await context([pending]);
    expect(await handlerOf(claimThreadMachineDeletionInternal)(ctx, { threadId: "thread-1", attemptId: "delete-1", worktreeStatus: "provisioning" })).toBe(true);
    expect(await handlerOf(recordThreadMachineInternal)(ctx, {
      authorId: "owner", threadId: "thread-1", attemptId: "a", sandboxId: "late",
    })).toBe(false);
    await expect(handlerOf(beginGitMutation)(ctx, { threadId: "thread-1", mutationId: "m", action: "commit" }))
      .rejects.toMatchObject({ data: { code: "THREAD_MACHINE_DELETING" } });
  });
});

describe("beginGitMutation", () => {
  it("does not start while a turn is running when the caller needs the checkout to itself", async () => {
    const run = { runId: "run-1", startedAt: Date.now(), status: "running" };
    const { ctx, thread } = await context([{ ...machineThread, run }]);
    const begin = (requireIdle?: boolean) => handlerOf(beginGitMutation)(ctx, { threadId: "thread-1", mutationId: "m", action: "pull", requireIdle });
    expect(await begin(true)).toEqual({ acquired: false, activeAction: undefined });
    expect(thread().gitLease).toBeUndefined();
    expect(await begin()).toEqual({ acquired: true });
  });
});

describe("machines of merged pull requests", () => {
  const merged = { repository: "Acme/App", number: 7, headSha: "abc", mergedAt: 100 };

  async function mergedContext(threads: Array<Record<string, unknown>>) {
    const { ctx } = await context(threads);
    const runAfter = vi.fn(async (_delay: number, _action: unknown, _args: Record<string, unknown>) => null);
    const server = {
      ...ctx,
      scheduler: { runAfter },
      auth: { getUserIdentity: async () => ({ issuer: MULTIBOX_SERVER_ISSUER, subject: MULTIBOX_SERVER_SUBJECT }) },
    };
    return { ctx, server, runAfter };
  }

  it("schedules deletion for every thread on the pull request that has its own machine", async () => {
    const pullRequest = { number: 7, url: "u", branch: "x" };
    const { ctx, server, runAfter } = await mergedContext([
      { ...machineThread, pullRequest },
      { ...machineThread, threadId: "found-by-git", sandboxId: "machine-2", gitStatus: { pullRequest: { number: 7 } } },
      { ...machineThread, threadId: "other", sandboxId: "machine-3", pullRequest: { ...pullRequest, number: 8 }, gitStatus: { pullRequest: { number: 7 } } },
      { ...machineThread, threadId: "no-machine", sandboxId: undefined, pullRequest },
      { ...machineThread, threadId: "other-project", projectId: "project-2", sandboxId: "machine-4", pullRequest },
    ]);
    await expect(handlerOf(deleteMergedPullRequestMachines)({ ...server, auth: ctx.auth }, merged)).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    await handlerOf(deleteMergedPullRequestMachines)(server, merged);
    expect(runAfter.mock.calls.map(([delay, , args]) => [delay, args.threadId, args.sandboxId, args.headSha])).toEqual([
      [0, "thread-1", "machine-1", "abc"],
      [0, "found-by-git", "machine-2", "abc"],
    ]);
  });

  it("keeps a machine while the thread has another open pull request, then clears it with every merged head", async () => {
    const { ctx, server, runAfter } = await mergedContext([{
      ...machineThread,
      featureBranch: "first",
      pullRequest: { number: 7, url: "u", branch: "first", state: "open" },
      morePullRequests: { total: 1, open: 1 },
    }]);
    await ctx.db.insert("threadPullRequests", {
      threadId: "thread-1", projectId: "project-1", authorId: "owner", number: 8, branch: "second", state: "open",
      autopilot: { enabled: true, pullRequestKey: "acme/app#8" },
    });
    const merge = (number: number, headSha: string) =>
      handlerOf(deleteMergedPullRequestMachines)(server, { repository: "acme/app", number, headSha, mergedAt: 1 });
    await merge(8, "second-head");
    expect(runAfter).not.toHaveBeenCalled();
    await merge(7, "first-head");
    expect(runAfter.mock.calls.map(([, , args]) => args.finishedShas)).toEqual([["first-head", "second-head"]]);
  });

  it("counts a machine as unused until someone messages the thread after the merge", async () => {
    const { ctx } = await context();
    const unused = (sandboxId = "machine-1") =>
      handlerOf(isMergedMachineUnusedInternal)(ctx, { threadId: "thread-1", sandboxId, mergedAt: 100 });
    await ctx.db.insert("messages", { threadId: "thread-1", role: "user", createdAt: 99 });
    expect(await unused()).toBe(true);
    expect(await unused("replaced")).toBe(false);
    await ctx.db.insert("messages", { threadId: "thread-1", role: "user", createdAt: 101 });
    expect(await unused()).toBe(false);
  });
});
