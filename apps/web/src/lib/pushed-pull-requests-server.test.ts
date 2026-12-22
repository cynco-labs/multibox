import { vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("./autopilot-trigger", { spy: true });

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, describe, it } from "@effect/vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpServerRequest } from "effect/http";
import { afterAll, beforeAll, expect } from "vite-plus/test";

import { triggerAutopilotForPullRequest } from "./autopilot-trigger";
import { ConvexServer } from "./convex-server";
import { GithubApi } from "./github-api";
import { GithubAccount } from "./github-oauth-server";
import { linkPushedPullRequests, parseBranchPushes, PUSHED_BRANCHES_COMMAND } from "./pushed-pull-requests-server";
import { WorkOSSession } from "./workos-session";

describe("reading pushed branches", () => {
  let root: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Ada <x>", "-c", "user.email=a@b.c", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "pushed-branches-"));
    git(root, "init", "-q", "--bare", "-b", "main", "origin.git");
    git(root, "clone", "-q", "origin.git", "seed");
    const seed = join(root, "seed");
    git(seed, "commit", "-q", "--allow-empty", "-m", "base");
    git(seed, "push", "-q", "origin", "HEAD:main", "HEAD:refs/heads/colleague");
    git(root, "clone", "-q", "origin.git", "work");
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const read = () => parseBranchPushes(execFileSync("bash", ["-c", PUSHED_BRANCHES_COMMAND], { cwd: join(root, "work"), encoding: "utf8" }));

  it("is empty before anything is pushed, and lists only branches pushed from this checkout", () => {
    const work = join(root, "work");
    assert.deepStrictEqual(read(), []);
    git(work, "fetch", "-q", "origin");
    git(work, "switch", "-q", "colleague");
    assert.deepStrictEqual(read(), []);
    const before = Math.floor(Date.now() / 1_000) * 1_000;
    for (const branch of ["feat/one", "feat/two"]) {
      git(work, "switch", "-q", "-c", branch, "origin/main");
      writeFileSync(join(work, "file.txt"), branch);
      git(work, "add", "-A");
      git(work, "commit", "-qm", branch);
      git(work, "push", "-q", "-u", "origin", branch);
    }
    const pushes = read();
    assert.deepStrictEqual(pushes.map(({ branch }) => branch).sort(), ["feat/one", "feat/two"]);
    assert.isTrue(pushes.every(({ pushedAt }) => pushedAt >= before && pushedAt <= Date.now()));
  });
});

describe("linkPushedPullRequests", () => {
  const run = (options: { unlinked: string[]; added?: boolean; author?: string }) => Effect.gen(function* () {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const call = (ref: FunctionReference<"query" | "mutation">, args: Record<string, unknown>) => Effect.sync(() => {
      const name = getFunctionName(ref);
      calls.push([name, args]);
      if (name === "threadPullRequests:unlinkedBranches") return options.unlinked.map((branch) => ({ branch, pushedAt: 5 }));
      if (name === "projects:get") return { repoOwner: "acme", repoName: "app" };
      return { key: "acme/app#8", added: options.added ?? true };
    });
    const pullRequestForBranch = vi.fn((_token: unknown, _owner: string, _repo: string, branch: string) => Effect.succeed(
      branch === "no-pr" ? undefined : { number: 8, htmlUrl: "u8", title: "Second", user: options.author ?? "Ada" } as never));
    const trigger = vi.mocked(triggerAutopilotForPullRequest).mockReset().mockResolvedValue({} as never);
    yield* linkPushedPullRequests({ projectId: "project-1", threadId: "thread-1" }, [{ branch: "second", pushedAt: 5 }]).pipe(
      Effect.provide(Layer.mergeAll(
        Layer.succeed(ConvexServer, { query: call, mutation: call } as unknown as ConvexServer["Service"]),
        WorkOSSession.layerTest(Option.some({ user: { id: "owner" } as never, accessToken: Redacted.make("t"), sessionId: "s" })),
        Layer.mock(GithubAccount)({ oauthToken: () => Effect.succeed(Redacted.make("gh")) }),
        Layer.mock(GithubApi)({ pullRequestForBranch, userIdentity: () => Effect.succeed({ username: "ada", name: "Ada", email: "a@b.c" }) }),
      )),
      Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(new Request("https://multibox.test"))),
    );
    return { calls, pullRequestForBranch, trigger };
  });

  it.effect("links the open pull request of a pushed branch and starts watching it", () => Effect.gen(function* () {
    const { calls, trigger } = yield* run({ unlinked: ["second", "no-pr"] });
    expect(calls.filter(([name]) => name === "threadPullRequests:link").map(([, args]) => args))
      .toEqual([{ threadId: "thread-1", number: 8, url: "u8", title: "Second", branch: "second", pushedAt: 5 }]);
    expect(trigger).toHaveBeenCalledExactlyOnceWith({ repository: "acme/app", number: 8 }, "linked-thread-1");
  }));

  it.effect("leaves a colleague's pull request alone when the agent only pushed to its branch", () => Effect.gen(function* () {
    const { calls, trigger } = yield* run({ unlinked: ["second"], author: "grace" });
    expect(calls.map(([name]) => name)).not.toContain("threadPullRequests:link");
    expect(trigger).not.toHaveBeenCalled();
  }));

  it.effect("asks GitHub nothing when every branch is known, and does not restart a known pull request", () => Effect.gen(function* () {
    const known = yield* run({ unlinked: [] });
    expect(known.pullRequestForBranch).not.toHaveBeenCalled();
    const again = yield* run({ unlinked: ["second"], added: false });
    expect(again.trigger).not.toHaveBeenCalled();
  }));
});
