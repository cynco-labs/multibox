import { v } from "convex/values";
import { Effect } from "effect";

import { mutation, query } from "./_generated/server";
import { machineThread } from "./lib/agentRun";
import { identityOrganizationId, requireOwnedProject, requireOwnedThread } from "./lib/auth";
import { runMutationHandler, runQueryHandler } from "./lib/functions";
import { findAutopilot, isOwnBranch, linkPullRequest, morePullRequestsOf, ownPullRequestState } from "./lib/threadPullRequests";

const branchPushValidator = v.object({ branch: v.string(), pushedAt: v.number() });

export const list = query({
  args: { threadId: v.string() },
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    const thread = yield* requireOwnedThread(args.threadId);
    const rows = yield* morePullRequestsOf(thread);
    return rows
      .sort((left, right) => right.number - left.number)
      .map(({ number, url, title, branch, state, autopilot }) => ({
        number,
        url,
        title,
        branch,
        state,
        pullRequestKey: autopilot.pullRequestKey,
        autopilot: { enabled: autopilot.enabled, needsUser: autopilot.needsUser, readiness: autopilot.readiness },
      }));
  })),
});

export const get = query({
  args: { threadId: v.string(), pullRequestKey: v.string() },
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    const thread = yield* requireOwnedThread(args.threadId);
    const target = yield* findAutopilot(thread, args.pullRequestKey);
    return target && {
      autopilot: target.state,
      branch: target.row?.branch,
    };
  })),
});

export const unlinkedBranches = query({
  args: { threadId: v.string(), pushes: v.array(branchPushValidator) },
  returns: v.array(branchPushValidator),
  handler: (ctx, args) => runQueryHandler(ctx, Effect.gen(function* () {
    const thread = yield* machineThread(yield* requireOwnedThread(args.threadId));
    const open = new Set((yield* morePullRequestsOf(thread)).filter(({ state }) => state === "open").map(({ branch }) => branch));
    const ownState = ownPullRequestState(thread);
    const ownIsOpen = thread.pullRequest !== undefined
      && (thread.pullRequest.imported !== undefined || (ownState !== "merged" && ownState !== "closed"));
    return args.pushes.filter(({ branch, pushedAt }) =>
      pushedAt >= thread.createdAt && branch !== thread.baseBranch && !open.has(branch) && !(ownIsOpen && isOwnBranch(thread, branch)));
  })),
});

export const link = mutation({
  args: {
    threadId: v.string(),
    number: v.number(),
    url: v.string(),
    title: v.string(),
    branch: v.string(),
    pushedAt: v.number(),
  },
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const { threadId, ...linked } = args;
    const thread = yield* machineThread(yield* requireOwnedThread(threadId));
    const project = yield* requireOwnedProject(thread.projectId, thread.authorId);
    return yield* linkPullRequest(thread, project, linked, yield* identityOrganizationId);
  })),
});
