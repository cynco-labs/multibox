import { type Infer, v } from "convex/values";
import { Clock, Effect } from "effect";

import type { Doc } from "../_generated/dataModel";
import { type AutopilotState, autopilotStateValidator, initialAutopilotState } from "./autopilot";
import { dbRead, dbWrite } from "./functions";
import { pullRequestStateValidator } from "./githubPullRequest";

export const threadPullRequestRowFields = {
  threadId: v.string(),
  projectId: v.string(),
  authorId: v.string(),
  number: v.number(),
  url: v.string(),
  title: v.optional(v.string()),
  branch: v.string(),
  state: pullRequestStateValidator,
  finalSha: v.optional(v.string()),
  pushedAt: v.number(),
  autopilot: autopilotStateValidator,
  createdAt: v.number(),
  updatedAt: v.number(),
};

export const morePullRequestsValidator = v.object({
  number: v.number(),
  total: v.number(),
  open: v.number(),
  needsUser: v.optional(v.boolean()),
});

export type PullRequestState = Infer<typeof pullRequestStateValidator>;
type Thread = Doc<"threads">;
type Row = Doc<"threadPullRequests">;

export interface LinkedPullRequest {
  readonly number: number;
  readonly url: string;
  readonly title?: string | undefined;
  readonly branch: string;
  readonly pushedAt: number;
}

export const morePullRequestsOf = (thread: Pick<Thread, "threadId" | "morePullRequests">) =>
  thread.morePullRequests
    ? dbRead((db) => db.query("threadPullRequests").withIndex("by_thread", (q) => q.eq("threadId", thread.threadId)).collect())
    : Effect.succeed([]);

const summarizeMorePullRequests = Effect.fnUntraced(function* (threadId: string) {
  const thread = yield* dbRead((db) => db.query("threads").withIndex("by_thread_id", (q) => q.eq("threadId", threadId)).unique());
  if (!thread) return;
  const rows = yield* dbRead((db) => db.query("threadPullRequests").withIndex("by_thread", (q) => q.eq("threadId", threadId)).collect());
  const open = rows.filter((row) => row.state === "open");
  const newest = Math.max(...(open.length > 0 ? open : rows).map(({ number }) => number));
  const needsUser = open.some(({ autopilot }) => autopilot.enabled && autopilot.needsUser);
  yield* dbWrite((db) => db.patch(thread._id, {
    morePullRequests: rows.length > 0 ? { number: newest, total: rows.length, open: open.length, ...(needsUser ? { needsUser } : {}) } : undefined,
  }));
});

export interface AutopilotTarget {
  readonly state: AutopilotState;
  readonly row?: Row;
}

export const findAutopilot = Effect.fnUntraced(function* (thread: Thread, key: string | undefined) {
  if (thread.autopilot && (key === undefined || thread.autopilot.pullRequestKey === key)) {
    const own: AutopilotTarget = { state: thread.autopilot };
    return own;
  }
  const row = (yield* morePullRequestsOf(thread)).find(({ autopilot }) => autopilot.pullRequestKey === key);
  if (!row) return null;
  const found: AutopilotTarget = { state: row.autopilot, row };
  return found;
});

export const saveAutopilot = Effect.fnUntraced(function* (
  thread: Thread,
  { row }: AutopilotTarget,
  autopilot: AutopilotState,
  state?: PullRequestState,
) {
  if (row) {
    yield* dbWrite((db) => db.patch(row._id, { autopilot, ...(state ? { state } : {}), updatedAt: autopilot.updatedAt }));
    return yield* summarizeMorePullRequests(row.threadId);
  }
  yield* dbWrite((db) => db.patch(thread._id, {
    autopilot,
    ...(state && thread.pullRequest && thread.pullRequest.state !== state ? { pullRequest: { ...thread.pullRequest, state } } : {}),
  }));
});

export const otherAutopilots = (thread: Thread) =>
  Effect.map(morePullRequestsOf(thread), (rows) => rows.map(({ autopilot }) => autopilot));

export const resetAutomaticTurns = Effect.fnUntraced(function* (thread: Thread, now: number) {
  const spent = (yield* morePullRequestsOf(thread)).filter(({ autopilot }) => autopilot.automaticTurns > 0 || autopilot.needsUser || autopilot.returnBranch);
  if (spent.length === 0) return;
  for (const row of spent) {
    yield* dbWrite((db) => db.patch(row._id, { autopilot: { ...row.autopilot, automaticTurns: 0, needsUser: undefined, returnBranch: undefined, updatedAt: now } }));
  }
  yield* summarizeMorePullRequests(thread.threadId);
});

export function isOwnBranch(thread: Pick<Thread, "featureBranch" | "pullRequest">, branch: string) {
  const imported = thread.pullRequest?.imported;
  if (imported) return branch === imported.headBranch || branch === thread.featureBranch;
  return !thread.featureBranch || branch === thread.featureBranch;
}

export function observedPullRequest(thread: Pick<Thread, "pullRequest" | "gitStatus">) {
  const observed = thread.gitStatus?.pullRequest;
  return !thread.pullRequest || observed?.number === thread.pullRequest.number ? observed : undefined;
}

export function ownPullRequestState(thread: Pick<Thread, "pullRequest" | "gitStatus">) {
  return thread.pullRequest?.state ?? observedPullRequest(thread)?.state ?? thread.pullRequest?.imported?.state;
}

export function hasOpenPullRequest(thread: Pick<Thread, "pullRequest" | "gitStatus" | "morePullRequests">) {
  if (thread.morePullRequests?.open) return true;
  const state = ownPullRequestState(thread);
  return thread.pullRequest !== undefined && state !== "merged" && state !== "closed";
}

const keepReplacedPullRequest = Effect.fnUntraced(function* (thread: Thread, repository: string, now: number) {
  const { pullRequest } = thread;
  if (!pullRequest) return;
  const autopilot = thread.autopilot
    ?? initialAutopilotState({ enabled: false, repository, pullRequestNumber: pullRequest.number, now });
  const observed = ownPullRequestState(thread);
  yield* dbWrite((db) => db.insert("threadPullRequests", {
    threadId: thread.threadId,
    projectId: thread.projectId,
    authorId: thread.authorId,
    number: pullRequest.number,
    url: pullRequest.url,
    title: pullRequest.imported?.title ?? observedPullRequest(thread)?.title,
    branch: pullRequest.branch,
    state: observed === "merged" ? "merged" : "closed",
    finalSha: pullRequest.finalSha,
    pushedAt: now,
    autopilot: { ...autopilot, pendingWake: undefined, needsUser: undefined },
    createdAt: now,
    updatedAt: now,
  }));
});

const takeFromOtherThreads = Effect.fnUntraced(function* (thread: Thread, key: string, linked: LinkedPullRequest) {
  const owner = yield* dbRead((db) => db
    .query("threads")
    .withIndex("by_author_project_pull_request", (q) =>
      q.eq("authorId", thread.authorId).eq("projectId", thread.projectId).eq("pullRequest.number", linked.number))
    .first());
  if (owner) return false;
  const rows = (yield* dbRead((db) => db
    .query("threadPullRequests")
    .withIndex("by_pull_request", (q) => q.eq("autopilot.pullRequestKey", key))
    .collect())).filter((row) => row.authorId === thread.authorId && row.threadId !== thread.threadId);
  if (rows.some((row) => row.pushedAt >= linked.pushedAt)) return false;
  for (const row of rows) {
    yield* dbWrite((db) => db.delete(row._id));
    yield* summarizeMorePullRequests(row.threadId);
  }
  return true;
});

export const linkPullRequest = Effect.fnUntraced(function* (
  thread: Thread,
  project: Pick<Doc<"projects">, "repoFullName">,
  linked: LinkedPullRequest,
  organizationId: string | undefined,
) {
  const now = yield* Clock.currentTimeMillis;
  const own = isOwnBranch(thread, linked.branch);
  const autopilot = initialAutopilotState({
    enabled: thread.autopilot?.enabled ?? true,
    repository: (own ? thread.pullRequest?.imported?.baseRepository : undefined) ?? project.repoFullName,
    pullRequestNumber: linked.number,
    organizationId,
    now,
  });
  const key = autopilot.pullRequestKey;
  const { number, url, title, branch, pushedAt } = linked;
  if (own) {
    const same = thread.pullRequest?.number === number;
    if (!same) yield* keepReplacedPullRequest(thread, thread.pullRequest?.imported?.baseRepository ?? project.repoFullName, now);
    yield* dbWrite((db) => db.patch(thread._id, {
      autopilot: thread.autopilot?.pullRequestKey === key ? thread.autopilot : autopilot,
      pullRequest: { ...(same ? thread.pullRequest : {}), number, url, branch, state: "open" },
      gitStatusInvalidatedAt: now,
      gitStatusInvalidationReason: "pull_request",
      updatedAt: now,
    }));
    if (!same) yield* summarizeMorePullRequests(thread.threadId);
    return { key, added: !same };
  }
  if (!(yield* takeFromOtherThreads(thread, key, linked))) return null;
  const existing = (yield* morePullRequestsOf(thread)).find((row) => row.autopilot.pullRequestKey === key);
  if (existing) {
    yield* dbWrite((db) => db.patch(existing._id, { url, title: title ?? existing.title, branch, state: "open", pushedAt, updatedAt: now }));
  } else {
    yield* dbWrite((db) => db.insert("threadPullRequests", {
      threadId: thread.threadId,
      projectId: thread.projectId,
      authorId: thread.authorId,
      number,
      url,
      title,
      branch,
      state: "open",
      pushedAt,
      autopilot,
      createdAt: now,
      updatedAt: now,
    }));
  }
  yield* summarizeMorePullRequests(thread.threadId);
  return { key, added: !existing };
});

export const markPullRequestState = Effect.fnUntraced(function* (
  thread: Thread,
  number: number,
  change: { readonly state: PullRequestState; readonly finalSha?: string | undefined },
) {
  if (thread.pullRequest?.number === number) {
    const pullRequest = { ...thread.pullRequest, ...change };
    yield* dbWrite((db) => db.patch(thread._id, { pullRequest }));
  }
  const row = (yield* morePullRequestsOf(thread)).find((candidate) => candidate.number === number);
  if (row) {
    yield* dbWrite((db) => db.patch(row._id, change));
    yield* summarizeMorePullRequests(thread.threadId);
  }
});

export const finishedHeads = (thread: Thread) =>
  Effect.map(morePullRequestsOf(thread), (rows) => [thread.pullRequest, ...rows].flatMap((pullRequest) => pullRequest?.finalSha ?? []));
