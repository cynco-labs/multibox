import "@tanstack/react-start/server-only";

import { runSandboxCommand, type SandboxSession } from "@kael/agent/sandbox";
import { api } from "@kael/backend/convex/_generated/api";
import { parsePullRequestKey } from "@kael/backend/convex/lib/autopilot";
import { sandboxCommandStdout } from "@kael/backend/convex/lib/sandboxCommandOutput";
import { Effect } from "effect";

import { asOwner } from "#/lib/autopilot-server";
import { triggerAutopilotForPullRequest } from "#/lib/autopilot-trigger";
import { ConvexServer } from "#/lib/convex-server";
import { GithubApi } from "#/lib/github-api";
import { currentUserGithubToken } from "#/lib/github-oauth-server";
import { WorkOSSession } from "#/lib/workos-session";

export interface BranchPush {
  readonly branch: string;
  readonly pushedAt: number;
}

const MAX_PUSHES = 200;
const MAX_LOOKUPS = 20;
const PUSH_LINE = /^(.+?):[0-9a-f]{40,64} [0-9a-f]{40,64} .*> (\d+) [+-]\d{4}\tupdate by push/;

export const PUSHED_BRANCHES_COMMAND =
  `cd "$(git rev-parse --git-path logs/refs/remotes/origin)" 2>/dev/null && grep -rH 'update by push' . | tail -n ${MAX_PUSHES} || true`;

export function parseBranchPushes(output: string): BranchPush[] {
  const newest = new Map<string, number>();
  for (const line of output.split("\n")) {
    const [, path = "", seconds] = PUSH_LINE.exec(line) ?? [];
    const branch = path.replace(/^\.\//, "");
    if (!branch) continue;
    newest.set(branch, Math.max(newest.get(branch) ?? 0, Number(seconds) * 1_000));
  }
  return [...newest].map(([branch, pushedAt]) => ({ branch, pushedAt })).sort((left, right) => right.pushedAt - left.pushedAt);
}

export const readBranchPushes = (session: SandboxSession) =>
  runSandboxCommand(session, PUSHED_BRANCHES_COMMAND, { timeoutSeconds: 10 }).pipe(
    Effect.map((result) => parseBranchPushes(sandboxCommandStdout(result) ?? "")),
  );

export const linkPushedPullRequests = Effect.fn("linkPushedPullRequests")(function* (
  thread: { readonly projectId: string; readonly threadId: string },
  pushes: readonly BranchPush[],
) {
  const convex = yield* ConvexServer;
  const unlinked = yield* convex.query(api.threadPullRequests.unlinkedBranches, { threadId: thread.threadId, pushes: [...pushes] });
  if (unlinked.length === 0) return;
  const project = yield* convex.query(api.projects.get, { projectId: thread.projectId });
  if (!project) return;
  const github = yield* GithubApi;
  const token = yield* currentUserGithubToken;
  const opened = yield* Effect.forEach(unlinked.slice(0, MAX_LOOKUPS), ({ branch, pushedAt }) =>
    Effect.map(
      github.pullRequestForBranch(token, project.repoOwner, project.repoName, branch, { state: "open" }),
      (pull) => pull ? [{ author: pull.user, linked: { number: pull.number, url: pull.htmlUrl, title: pull.title, branch, pushedAt } }] : [],
    ), { concurrency: 4 });
  const pulls = opened.flat();
  if (pulls.length === 0) return;
  const { user } = yield* WorkOSSession.use((session) => session.requireAuth);
  const { username } = yield* github.userIdentity(user, token);
  const own = pulls.filter(({ author }) => author.toLowerCase() === username.toLowerCase());
  yield* Effect.forEach(own, ({ linked: pull }) => Effect.gen(function* () {
    const linked = yield* convex.mutation(api.threadPullRequests.link, { threadId: thread.threadId, ...pull });
    if (!linked?.added) return;
    yield* Effect.tryPromise(() => triggerAutopilotForPullRequest(parsePullRequestKey(linked.key), `linked-${thread.threadId}`));
  }), { discard: true });
});

export const linkPushedPullRequestsAs = (
  owner: { readonly authorId: string; readonly organizationId?: string },
  thread: Parameters<typeof linkPushedPullRequests>[0],
  pushes: readonly BranchPush[],
) => linkPushedPullRequests(thread, pushes).pipe(asOwner(owner));
