import { vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));

import { BoatApi, Sandboxes, type SandboxHandle, type SdkSandboxHandle } from "@kael/agent/sandbox";
import type { Doc } from "@kael/backend/convex/_generated/dataModel";
import { assert, describe, it } from "@effect/vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { Effect, Exit, Layer, Option, Redacted } from "effect";
import { HttpServerRequest } from "effect/http";

import { ConvexServer } from "./convex-server";
import { GithubApi, GithubConnectionError } from "./github-api";
import { GithubAccount, GithubApp } from "./github-oauth-server";
import { threadGitLock } from "./thread-git-mutation-server";
import { belongsToThread, runThreadGitWorkflow } from "./thread-git-workflow-server";
import { WorkOSClient } from "./workos-client";
import { WorkOSSession } from "./workos-session";

type Answers = Record<string, (args: Record<string, unknown>) => unknown>;

function fakeConvex(answers: Answers) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const call = (ref: FunctionReference<"query" | "mutation" | "action">, args: Record<string, unknown>) => Effect.suspend(() => {
    const name = getFunctionName(ref);
    calls.push({ name, args });
    const answer = answers[name];
    if (!answer) return Effect.die(new Error(`Unexpected Convex call ${name}`));
    const value = answer(args);
    return Effect.isEffect(value) ? value : Effect.succeed(value);
  });
  const convex = { query: call, mutation: call, action: call } as unknown as ConvexServer["Service"];
  return { calls, names: () => calls.map((entry) => entry.name), layer: Layer.succeed(ConvexServer, convex) };
}

const request = HttpServerRequest.fromWeb(new Request("http://multibox.test/api/project/project-1/thread/thread-1"));

describe("threadGitLock", () => {
  it.effect("fails with the running action when another operation holds the lock", () => {
    const convex = fakeConvex({ "threads:beginGitMutation": () => ({ acquired: false, activeAction: "commit_push" }) });
    return Effect.gen(function* () {
      const failure = yield* Effect.flip(Effect.scoped(threadGitLock("thread-1", "pull")));
      assert.strictEqual(failure._tag, "ThreadGitMutationConflictError");
      assert.deepStrictEqual(convex.names(), ["threads:beginGitMutation"]);
    }).pipe(Effect.provide(convex.layer), Effect.provideService(HttpServerRequest.HttpServerRequest, request));
  });

  it.effect("releases the lock when the work under it fails", () => {
    const convex = fakeConvex({
      "threads:beginGitMutation": () => ({ acquired: true }),
      "threads:endGitMutation": () => null,
    });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(Effect.scoped(Effect.andThen(threadGitLock("thread-1", "rename_branch"), Effect.fail("boom"))));
      assert.isTrue(Exit.isFailure(exit));
      assert.deepStrictEqual(convex.names(), ["threads:beginGitMutation", "threads:endGitMutation"]);
      assert.strictEqual(convex.calls[1]?.args.mutationId, convex.calls[0]?.args.mutationId);
    }).pipe(Effect.provide(convex.layer), Effect.provideService(HttpServerRequest.HttpServerRequest, request));
  });
});

const project = {
  projectId: "project-1",
  repoOwner: "acme",
  repoName: "widget",
} as Doc<"projects">;

const thread = {
  threadId: "thread-1",
  projectId: "project-1",
  title: "Fix the widget",
  worktreeStatus: "ready",
  baseBranch: "main",
  featureBranch: "multibox/fix-widget",
  worktreePath: "/home/widget",
  headSha: "abc123",
  sandboxId: "sandbox-1",
} as Doc<"threads">;

const operation = {
  operationId: "operation-1",
  requestedAction: "commit",
  status: "running",
  phaseResults: [],
} as unknown as Doc<"gitOperations">;

function sandboxOnBranch(branch: string, porcelain = "", sandboxId = "sandbox-1") {
  const sdk = {
    run: async (command: string) => ({
      exitCode: 0,
      stdout: command === "git branch --show-current" ? `${branch}\n` : command === "git rev-parse HEAD" ? "abc\n" : porcelain,
    }),
  } as unknown as SdkSandboxHandle;
  const sandbox = { id: sandboxId, sdk } as SandboxHandle;
  return Layer.mock(Sandboxes)({
    connect: (requested) => Effect.sync(() => {
      assert.strictEqual(requested, sandboxId);
      return sandbox;
    }),
  });
}

const workflowLayer = (convex: Layer.Layer<ConvexServer>, user: Option.Option<{ email: string }>, sandboxes: Layer.Layer<Sandboxes>) =>
  Layer.mergeAll(
    convex,
    sandboxes,
    WorkOSSession.layerTest(Option.map(user, (signedIn) => ({
      user: { id: "user-1", firstName: "Ada", lastName: "Lovelace", ...signedIn } as never,
      accessToken: Redacted.make("access-token"),
      sessionId: "session-1",
    }))),
    Layer.mock(GithubApi)({}),
    Layer.mock(GithubApp)({}),
    Layer.mock(GithubAccount)({}),
  );

const runAction = (action: "commit" | "create_pr" | "push" | "push_create_pr", branch?: string, on: Doc<"threads"> = thread) => runThreadGitWorkflow({
  branch,
  request: new Request("http://multibox.test/api/project/project-1/thread/thread-1", { method: "POST" }),
  project,
  thread: on,
  sandbox: { sandboxId: "sandbox-1" },
  input: { operationId: "operation-1", action },
}).pipe(
  Effect.provideService(HttpServerRequest.HttpServerRequest, request),
  Effect.provide(Layer.mergeAll(
    WorkOSClient.layerTest({}),
    Layer.succeed(BoatApi, {} as BoatApi["Service"]),
  )),
);

const runCommit = runAction("commit");

describe("runThreadGitWorkflow", () => {
  it.effect("records a failing phase, releases the lease, and answers with the latest operation", () => {
    const convex = fakeConvex({
      "threads:beginGitOperation": () => ({ acquired: true, operation }),
      "threads:startGitOperationPhase": () => null,
      "threads:failGitOperation": () => null,
      "threads:releaseGitOperationLease": () => null,
      "threads:getGitOperation": () => ({ ...operation, status: "failed" }),
    });
    return Effect.gen(function* () {
      const response = yield* runCommit;
      assert.strictEqual(response.status, 500);
      const body = yield* Effect.promise(() => response.json());
      assert.strictEqual(body.error.code, "BRANCH_MISMATCH");
      assert.isFalse(body.error.retryable);
      assert.strictEqual(body.operation.status, "failed");
      assert.deepStrictEqual(convex.names(), [
        "threads:beginGitOperation",
        "threads:startGitOperationPhase",
        "threads:failGitOperation",
        "threads:releaseGitOperationLease",
        "threads:getGitOperation",
      ]);
    }).pipe(Effect.provide(workflowLayer(convex.layer, Option.some({ email: "ada@example.com" }), sandboxOnBranch("main"))));
  });

  const commitOn = (checkedOut: string, branch?: string) => {
    const convex = fakeConvex({
      "threads:beginGitOperation": () => ({ acquired: true, operation: { ...operation, phaseResults: [{ phase: "validate", status: "succeeded", startedAt: 1 }] } }),
      "threads:startGitOperationPhase": () => null,
      "threads:completeGitOperationPhase": () => null,
      "threads:failGitOperation": () => null,
      "threads:markChangesCommitted": () => null,
      "threads:completeGitOperation": () => null,
      "threads:releaseGitOperationLease": () => null,
      "threads:getGitOperation": () => operation,
    });
    return Effect.gen(function* () {
      yield* runAction("commit", branch);
      return convex.calls.find(({ name }) => name === "threads:markChangesCommitted")?.args.branch;
    }).pipe(Effect.provide(workflowLayer(convex.layer, Option.some({ email: "ada@example.com" }), sandboxOnBranch(checkedOut))));
  };

  it.effect("works on the branch that is checked out, and refuses when autopilot expects a different one", () => Effect.gen(function* () {
    assert.strictEqual(yield* commitOn("feat/second"), "feat/second");
    assert.strictEqual(yield* commitOn("feat/second", "feat/second"), "feat/second");
    assert.strictEqual(yield* commitOn("feat/second", "multibox/fix-widget"), undefined);
  }));

  it.effect("pushes to an imported pull request's fork, but opens its replacement from the project's own repository", () => {
    const pushedTo = (action: "push" | "push_create_pr", state: "open" | "merged") => Effect.gen(function* () {
      const convex = fakeConvex({
        "threads:beginGitOperation": () => ({ acquired: true, operation: { ...operation, requestedAction: action } }),
        "threads:failGitOperation": () => null,
        "threads:releaseGitOperationLease": () => null,
        "threads:getGitOperation": () => operation,
      });
      const repositories: string[] = [];
      const imported = { headRepository: "fork/widget", headBranch: "patch", state: "open" };
      const on = { ...thread, pullRequest: { number: 7, url: "u7", branch: "patch", state, imported } } as Doc<"threads">;
      yield* runAction(action, undefined, on).pipe(Effect.provide(Layer.mergeAll(
        convex.layer,
        sandboxOnBranch("multibox/fix-widget"),
        WorkOSSession.layerTest(Option.some({
          user: { id: "user-1", email: "ada@example.com" } as never, accessToken: Redacted.make("access-token"), sessionId: "session-1",
        })),
        Layer.mock(GithubAccount)({ oauthToken: () => Effect.succeed(Redacted.make("user-token")) }),
        Layer.mock(GithubApi)({
          userIdentity: () => Effect.succeed({ name: "Ada", email: "ada@example.com", username: "ada" }),
          requireWriteAccess: (_token, owner, repo) => {
            repositories.push(`${owner}/${repo}`);
            return Effect.fail(new GithubConnectionError({ message: "stop here" }));
          },
        }),
        Layer.mock(GithubApp)({}),
      )));
      return repositories;
    });
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* pushedTo("push", "open"), ["fork/widget"]);
      assert.deepStrictEqual(yield* pushedTo("push_create_pr", "open"), ["fork/widget"]);
      assert.deepStrictEqual(yield* pushedTo("push_create_pr", "merged"), ["acme/widget"]);
    });
  });

  it("does not take over a colleague's pull request found on another branch", () => {
    assert.isTrue(belongsToThread(thread, "feat/second", undefined, "ada"));
    assert.isTrue(belongsToThread(thread, "feat/second", "Ada", "ada"));
    assert.isFalse(belongsToThread(thread, "feat/second", "grace", "ada"));
    assert.isTrue(belongsToThread(thread, "multibox/fix-widget", "grace", "ada"));
  });

  it.effect("refuses to open a pull request for a user who cannot push, before any write token exists", () => {
    const convex = fakeConvex({
      "threads:beginGitOperation": () => ({ acquired: true, operation: { ...operation, requestedAction: "create_pr" } }),
      "threads:failGitOperation": () => null,
      "threads:releaseGitOperationLease": () => null,
      "threads:getGitOperation": () => ({ ...operation, requestedAction: "create_pr", status: "failed" }),
    });
    const minted: string[] = [];
    const layer = Layer.mergeAll(
      convex.layer,
      sandboxOnBranch("multibox/fix-widget"),
      WorkOSSession.layerTest(Option.some({
        user: { id: "user-1", firstName: "Ada", lastName: "Lovelace", email: "ada@example.com" } as never,
        accessToken: Redacted.make("access-token"),
        sessionId: "session-1",
      })),
      Layer.mock(GithubAccount)({ oauthToken: () => Effect.succeed(Redacted.make("user-token")) }),
      Layer.mock(GithubApi)({
        userIdentity: () => Effect.succeed({ name: "Ada", email: "ada@example.com", username: "ada" }),
        requireWriteAccess: () => Effect.fail(new GithubConnectionError({ message: "Your GitHub account cannot push to acme/widget." })),
      }),
      Layer.mock(GithubApp)({
        repositoryWriteTokenForFullName: (fullName) => Effect.sync(() => { minted.push(`write ${fullName}`); return Redacted.make("write"); }),
        repositoryReadToken: (owner, repo) => Effect.sync(() => { minted.push(`read ${owner}/${repo}`); return Redacted.make("read"); }),
      }),
    );
    return Effect.gen(function* () {
      const response = yield* runAction("create_pr");
      assert.notStrictEqual(response.status, 200);
      assert.deepStrictEqual(minted, []);
      assert.include(convex.names(), "threads:failGitOperation");
    }).pipe(Effect.provide(layer));
  });
});
