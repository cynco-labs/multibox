import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./lib/rateLimits", () => import("./lib/rateLimits.test-helper"));

import { observe, setEnabled, threadsForPullRequest } from "./autopilot";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";
import { createTurn } from "./messages";
import { get, link, list, unlinkedBranches } from "./threadPullRequests";
import {
  beginGitMutation,
  endGitMutation,
  markChangesCommitted,
  markPullRequestCreated,
  markRunFinishedFromAgentInternal,
  markRunStarted,
  finishedHeadsInternal,
  recordPullRequestState,
  type RunFinishedFromAgent,
} from "./threads";

const created = handlerOf(markPullRequestCreated);
const linked = handlerOf(link);
const listed = handlerOf(list);
const loaded = handlerOf(get);
const unlinked = handlerOf(unlinkedBranches);
const observed = handlerOf(observe);
const toggled = handlerOf(setEnabled);
const lookup = handlerOf(threadsForPullRequest);
const turn = handlerOf(createTurn);
const started = handlerOf(markRunStarted);
const finished = handlerOf(markRunFinishedFromAgentInternal);
const committed = handlerOf(markChangesCommitted);

beforeAll(() => vi.stubEnv("WORKOS_CLIENT_ID", "client_test"));
afterAll(() => vi.unstubAllEnvs());

const thread = (threadId: string, featureBranch: string) => ({ threadId, projectId: "project-1", authorId: "owner", featureBranch, baseBranch: "main", createdAt: 5 });
const pull = (number: number, branch: string, pushedAt = 1) =>
  ({ number, url: `https://github.com/acme/app/pull/${number}`, title: `PR ${number}`, branch, pushedAt });
const KEY_8 = "acme/app#8";
const ciFailed = { status: "needs_fix", reason: "ci" } as const;
const ciWake = { kind: "ci", key: "ci:b1" } as const;

function context() {
  const { db, rows } = fakeDb({
    projects: [{ projectId: "project-1", authorId: "owner", repoFullName: "acme/app", repoOwner: "acme", repoName: "app" }],
    threads: [thread("thread-1", "first"), thread("thread-2", "elsewhere")],
  });
  const as = (identity: { subject: string; issuer?: string; client_id?: string }) => ({ db, auth: { getUserIdentity: async () => identity } });
  const row = (threadId: string) => rows("threads").find((candidate) => candidate.threadId === threadId)!;
  return {
    owner: as({ subject: "owner", issuer: "https://api.workos.com/", client_id: "client_test" }),
    other: as({ subject: "someone-else", issuer: "https://api.workos.com/", client_id: "client_test" }),
    server: as({ subject: MULTIBOX_SERVER_SUBJECT, issuer: MULTIBOX_SERVER_ISSUER }),
    row,
    more: () => rows("threadPullRequests"),
  };
}

async function withTwoPullRequests() {
  const test = context();
  await created(test.owner, { threadId: "thread-1", branch: "first", url: "u7", number: 7 });
  await linked(test.owner, { threadId: "thread-1", ...pull(8, "second") });
  const observeSecond = async () => observed(test.owner, {
    threadId: "thread-1",
    pullRequestKey: KEY_8,
    state: "open",
    feedbackCursor: ((await loaded(test.owner, { threadId: "thread-1", pullRequestKey: KEY_8 })) as { autopilot: { feedbackCursor: string } }).autopilot.feedbackCursor,
    headSha: "b1",
    readiness: ciFailed,
    candidates: [ciWake],
  });
  return { ...test, observeSecond };
}

describe("several pull requests on one thread", () => {
  it("keeps the thread's own pull request and adds others beside it, each with its own autopilot", async () => {
    const { owner, server, row, more } = await withTwoPullRequests();
    expect(row("thread-1")).toMatchObject({ pullRequest: { number: 7, state: "open" }, morePullRequests: { total: 1, open: 1 } });
    expect(await listed(owner, { threadId: "thread-1" })).toMatchObject([{ number: 8, branch: "second", state: "open", pullRequestKey: KEY_8, autopilot: { enabled: true } }]);
    expect(await lookup(server, { repository: "acme/app", number: 8 })).toEqual([{ threadId: "thread-1", authorId: "owner", organizationId: undefined }]);
    expect(await linked(owner, { threadId: "thread-1", ...pull(8, "second", 2) })).toEqual({ key: KEY_8, added: false });
    expect(more()).toHaveLength(1);
  });

  it("does not show or link another user's thread", async () => {
    const { other } = await withTwoPullRequests();
    await expect(listed(other, { threadId: "thread-1" })).rejects.toThrow();
    await expect(linked(other, { threadId: "thread-1", ...pull(9, "third") })).rejects.toThrow();
    await expect(toggled(other, { threadId: "thread-1", pullRequestKey: KEY_8, enabled: false })).rejects.toThrow();
  });

  it("starts a new pull request with autopilot off when the user turned it off for this thread", async () => {
    const { owner, more } = context();
    await created(owner, { threadId: "thread-1", branch: "first", url: "u7", number: 7 });
    await toggled(owner, { threadId: "thread-1", enabled: false });
    await linked(owner, { threadId: "thread-1", ...pull(8, "second") });
    expect(more()[0]).toMatchObject({ autopilot: { enabled: false } });
  });

  it("gives a pull request to the last thread that pushed to its branch, but never takes a thread's own", async () => {
    const { owner, row, more } = await withTwoPullRequests();
    expect(await linked(owner, { threadId: "thread-2", ...pull(8, "second", 1) })).toBeNull();
    expect(await linked(owner, { threadId: "thread-2", ...pull(8, "second", 5) })).toEqual({ key: KEY_8, added: true });
    expect(more().map(({ threadId }) => threadId)).toEqual(["thread-2"]);
    expect(row("thread-1").morePullRequests).toBeUndefined();
    expect(await linked(owner, { threadId: "thread-2", ...pull(7, "first", 9) })).toBeNull();
    expect(row("thread-1")).toMatchObject({ pullRequest: { number: 7 } });
  });

  it("keeps a merged pull request in the list when its branch opens another", async () => {
    const { owner, row, more } = context();
    await created(owner, { threadId: "thread-1", branch: "first", url: "u7", number: 7 });
    row("thread-1").pullRequest = { number: 7, url: "u7", branch: "first", state: "merged", finalSha: "a1" };
    await created(owner, { threadId: "thread-1", branch: "first", url: "u9", number: 9 });
    expect(row("thread-1")).toMatchObject({ pullRequest: { number: 9, state: "open" }, autopilot: { pullRequestKey: "acme/app#9" }, morePullRequests: { total: 1, open: 0 } });
    expect(row("thread-1").pullRequest).not.toHaveProperty("finalSha");
    expect(more()[0]).toMatchObject({ number: 7, state: "merged", finalSha: "a1" });
  });

  it("asks about pushed branches only when no open pull request is known for them", async () => {
    const { owner, row } = await withTwoPullRequests();
    const asked = async (pushedAt = 10) =>
      (await unlinked(owner, { threadId: "thread-1", pushes: ["main", "first", "second", "third"].map((branch) => ({ branch, pushedAt })) }) as { branch: string }[])
        .map(({ branch }) => branch);
    expect(await asked()).toEqual(["third"]);
    expect(await asked(4)).toEqual([]);
    row("thread-1").pullRequest = { number: 7, url: "u7", branch: "first", state: "merged" };
    expect(await asked()).toEqual(["first", "third"]);
  });

  it("wakes, records and publishes the pull request that needs it without touching the other", async () => {
    const { owner, row, more, observeSecond } = await withTwoPullRequests();
    const own = structuredClone(row("thread-1").autopilot);
    expect(await observeSecond()).toEqual({ action: "start", wake: ciWake });
    const message = { projectId: "project-1", threadId: "thread-1", userMessage: { messageId: "wake", parts: [] }, assistantMessageId: "auto", agentPersistenceTokenHash: "hash" };
    await expect(turn(owner, { ...message, automatic: { wakeKey: ciWake.key } })).rejects.toThrow();
    await turn(owner, { ...message, automatic: { wakeKey: ciWake.key, pullRequestKey: KEY_8 } });
    expect(row("thread-1").autopilot).toEqual(own);
    expect(more()[0]).toMatchObject({ autopilot: { automaticAssistantMessageId: "auto", automaticTurns: 1 } });
    await started(owner, { threadId: "thread-1", runId: "run-1", assistantMessageId: "auto" });
    const done = await finished(owner, { threadId: "thread-1", assistantMessageId: "auto", tokenHash: "hash", runId: "run-1", outcome: "succeeded" }) as RunFinishedFromAgent;
    expect(done.autopilot).toMatchObject({ pullRequestKey: KEY_8, automatic: true });
    expect(row("thread-1").alert).toBeUndefined();
  });

  it("hands the checkout's Git lease to the turn that needs it, so no other wake can switch the branch in between", async () => {
    const { owner, row, more, observeSecond } = await withTwoPullRequests();
    await observeSecond();
    const lock = (mutationId: string) => handlerOf(beginGitMutation)(owner, { threadId: "thread-1", mutationId, action: "pull", requireIdle: true });
    const wake = (gitMutationId: string) => turn(owner, {
      projectId: "project-1", threadId: "thread-1", userMessage: { messageId: "wake", parts: [] }, assistantMessageId: "auto",
      automatic: { wakeKey: ciWake.key, pullRequestKey: KEY_8, gitMutationId, returnBranch: "first" },
    });
    await expect(wake("expired")).rejects.toThrow();
    expect(await lock("second")).toEqual({ acquired: true });
    expect(await lock("own")).toMatchObject({ acquired: false });
    await expect(wake("own")).rejects.toThrow();
    await wake("second");
    expect(row("thread-1")).toMatchObject({ gitLease: undefined, run: { status: "queued" } });
    expect(more()[0]).toMatchObject({ autopilot: { returnBranch: "first" } });
    expect(await lock("own")).toMatchObject({ acquired: false });
    await handlerOf(endGitMutation)(owner, { threadId: "thread-1", mutationId: "second" });
  });

  it("remembers the branch to return to across automatic turns, until the user writes", async () => {
    const { owner, row, more, observeSecond } = await withTwoPullRequests();
    more()[0]!.autopilot = { ...more()[0]!.autopilot as object, returnBranch: "first" };
    await observeSecond();
    const message = { projectId: "project-1", threadId: "thread-1" };
    await turn(owner, { ...message, userMessage: { messageId: "wake", parts: [] }, assistantMessageId: "auto", automatic: { wakeKey: ciWake.key, pullRequestKey: KEY_8 } });
    expect(more()[0]).toMatchObject({ autopilot: { returnBranch: "first" } });
    row("thread-1").run = undefined;
    await turn(owner, { ...message, userMessage: { messageId: "m", parts: [] }, assistantMessageId: "a" });
    expect(more()[0]).toMatchObject({ autopilot: { returnBranch: undefined } });
  });

  it("does not switch branches under a subagent that shares the checkout", async () => {
    const { owner, row } = await withTwoPullRequests();
    await owner.db.insert("threads", {
      ...thread("child", "first"),
      subagent: { parentThreadId: "thread-1", machineThreadId: "thread-1", path: "1", prompt: "x", placement: "shared", startedAt: 1 },
      run: { status: "running", runId: "run-child", assistantMessageId: "c" },
    });
    expect(await handlerOf(beginGitMutation)(owner, { threadId: "thread-1", mutationId: "m", action: "pull", requireIdle: true }))
      .toEqual({ acquired: false, activeAction: undefined });
    expect(row("thread-1").gitLease).toBeUndefined();
  });

  it("follows GitHub when a pull request closes or reopens, even with autopilot off", async () => {
    const { owner, server, row, more } = await withTwoPullRequests();
    await toggled(owner, { threadId: "thread-1", pullRequestKey: KEY_8, enabled: false });
    const change = (number: number, state: "open" | "closed") => handlerOf(recordPullRequestState)(server, { repository: "Acme/App", number, state, ...(state === "closed" ? { headSha: `head-${number}` } : {}) });
    await change(8, "closed");
    await change(7, "closed");
    expect(more()[0]).toMatchObject({ state: "closed" });
    expect(row("thread-1")).toMatchObject({ pullRequest: { state: "closed" }, morePullRequests: { open: 0 } });
    expect(await handlerOf(finishedHeadsInternal)(owner, { threadId: "thread-1" })).toEqual(["head-7", "head-8"]);
    await change(8, "open");
    expect(await handlerOf(finishedHeadsInternal)(owner, { threadId: "thread-1" })).toEqual(["head-7"]);
    expect(row("thread-1")).toMatchObject({ morePullRequests: { open: 1 } });
    await expect(handlerOf(recordPullRequestState)(owner, { repository: "acme/app", number: 8, state: "closed" })).rejects.toThrow();
  });

  it("lists the merged heads of every pull request, so their commits do not count as unpushed", async () => {
    const { owner, row, more } = await withTwoPullRequests();
    row("thread-1").pullRequest = { number: 7, url: "u7", branch: "first", state: "merged", finalSha: "a1" };
    Object.assign(more()[0]!, { state: "merged", finalSha: "b1" });
    expect(await handlerOf(finishedHeadsInternal)(owner, { threadId: "thread-1" })).toEqual(["a1", "b1"]);
  });

  it("still hands back another pull request's wake when the user stops an automatic run", async () => {
    const { owner, row, more } = await withTwoPullRequests();
    row("thread-1").run = { status: "running", runId: "run-1", assistantMessageId: "a" };
    row("thread-1").autopilot = { ...row("thread-1").autopilot as object, pendingWake: true, automaticAssistantMessageId: "a" };
    more()[0]!.autopilot = { ...more()[0]!.autopilot as object, pendingWake: true };
    await owner.db.insert("messages", { threadId: "thread-1", projectId: "project-1", authorId: "owner", messageId: "a", role: "assistant", agentPersistenceTokenHash: "hash" });
    const done = await finished(owner, { threadId: "thread-1", assistantMessageId: "a", tokenHash: "hash", runId: "run-1", outcome: "cancelled" }) as RunFinishedFromAgent;
    expect(done.autopilot).toMatchObject({ pullRequestKey: KEY_8, automatic: false });
    expect(done.autopilot).not.toHaveProperty("alsoWaiting");
  });

  it("hands back every pull request that waited for the run", async () => {
    const { owner, row, observeSecond } = await withTwoPullRequests();
    row("thread-1").run = { status: "running", runId: "run-1", assistantMessageId: "a" };
    row("thread-1").autopilot = { ...row("thread-1").autopilot as object, pendingWake: true };
    await owner.db.insert("messages", { threadId: "thread-1", projectId: "project-1", authorId: "owner", messageId: "a", role: "assistant", agentPersistenceTokenHash: "hash" });
    expect(await observeSecond()).toEqual({ action: "queue" });
    const done = await finished(owner, { threadId: "thread-1", assistantMessageId: "a", tokenHash: "hash", runId: "run-1", outcome: "succeeded" }) as RunFinishedFromAgent;
    expect(done.autopilot).toMatchObject({ pullRequestKey: "acme/app#7", automatic: false, alsoWaiting: [KEY_8] });
  });

  it("clears a spent pull request when the user writes", async () => {
    const { owner, row, more } = await withTwoPullRequests();
    more()[0]!.autopilot = { ...more()[0]!.autopilot as object, needsUser: true, automaticTurns: 6 };
    row("thread-1").morePullRequests = { number: 8, total: 1, open: 1, needsUser: true };
    await turn(owner, { projectId: "project-1", threadId: "thread-1", userMessage: { messageId: "m", parts: [] }, assistantMessageId: "a" });
    expect(more()[0]).toMatchObject({ autopilot: { automaticTurns: 0, needsUser: undefined } });
    expect(row("thread-1").morePullRequests).toEqual({ number: 8, total: 1, open: 1 });
  });

  it("does not move the thread's own head when another branch is committed or pushed", async () => {
    const { owner, row } = await withTwoPullRequests();
    await committed(owner, { threadId: "thread-1", status: "pushed", branch: "first", commitSha: "a1" });
    await committed(owner, { threadId: "thread-1", status: "pushed", branch: "second", commitSha: "b1" });
    expect(row("thread-1")).toMatchObject({ headSha: "a1", upstreamBranch: "origin/first" });
  });
});
