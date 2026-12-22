import { vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));

import { assert, describe, it } from "@effect/vitest";
import { getFunctionName } from "convex/server";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpServerRequest } from "effect/http";
import { beforeEach } from "vite-plus/test";

import { deleteAccount } from "./account-deletion-server";
import { transactionKey } from "./chatgpt-server";
import { ConvexCallError, ConvexServer } from "./convex-server";
import { GithubApi, GithubConnectionError } from "./github-api";
import { completeGithubAppUserAuthorization, GithubAppUserOAuth, startGithubAppUserAuthorization } from "./github-app-user-server";
import { saveHarnessKey } from "./harness-keys-server";
import { addMcpServer } from "./mcp-store-server";
import { TriggerError, TriggerRuns } from "./trigger-agent-run-server";
import { WorkOSClient } from "./workos-client";
import { type WorkOSAuth, WorkOSSession } from "./workos-session";
import { vaultObjectName } from "./workos-vault-store";
import { fakeVault, resetFakeVault, vaultObjectsByName } from "./workos-vault-store.fake";

beforeEach(() => {
  resetFakeVault();
});

const HOUR = 60 * 60 * 1000;
const user = { id: "user-1", firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", emailVerified: true };
const auth = { user, sessionId: "session-1", accessToken: Redacted.make("workos-token") } as WorkOSAuth;
const otherUser = "user-2";

interface Options {
  readonly failRuns?: boolean;
  readonly failMachines?: boolean;
  readonly failGithub?: boolean;
  readonly failStart?: boolean;
  readonly userMissing?: boolean;
}

function harness(options: Options = {}) {
  const calls: string[] = [];
  const record = (call: string) => Effect.sync(() => void calls.push(call));
  const convexCall = (kind: string) => (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = `${kind} ${getFunctionName(ref)}`;
    calls.push(name);
    if (name === "query projects:list") return Effect.succeed([{ projectId: "project-1" }, { projectId: "project-2" }]);
    if (name === "actingAction accountDeletionActions:releaseMachines") {
      return options.failMachines ? Effect.fail(new ConvexCallError({ message: "Boat is down" })) : Effect.succeed({ machines: 2, failed: 0 });
    }
    if (name === "actingMutation accountDeletion:start" && options.failStart) return Effect.fail(new ConvexCallError({ message: "Convex is down" }));
    return Effect.succeed(null);
  };
  const deleteUser = vi.fn(async (userId: string) => {
    calls.push(`workos deleteUser ${userId}`);
    if (options.userMissing) throw Object.assign(new Error("Not found"), { status: 404 });
  });
  const layer = Layer.mergeAll(
    Layer.succeed(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(new Request("https://multibox.test/api/account"))),
    WorkOSClient.layerTest({ vault: fakeVault as never, userManagement: { deleteUser } as never }),
    WorkOSSession.layerTest(Option.some(auth)),
    Layer.succeed(ConvexServer, ConvexServer.of({
      query: convexCall("query") as ConvexServer["Service"]["query"],
      mutation: convexCall("mutation") as ConvexServer["Service"]["mutation"],
      actingMutation: convexCall("actingMutation") as ConvexServer["Service"]["actingMutation"],
      action: convexCall("action") as ConvexServer["Service"]["action"],
      actingAction: convexCall("actingAction") as ConvexServer["Service"]["actingAction"],
    })),
    Layer.succeed(TriggerRuns, TriggerRuns.of({
      retrieve: () => Effect.succeedNone,
      cancel: (runId) => record(`trigger cancel ${runId}`),
      listActive: (tag) => options.failRuns
        ? Effect.fail(new TriggerError({ message: "Trigger is down", cause: null }))
        : Effect.as(record(`trigger list ${tag}`), [`run-of-${tag}`]),
    })),
    Layer.succeed(GithubAppUserOAuth, GithubAppUserOAuth.of({
      authorizeUrl: (state) => Effect.succeed(`https://github.com/login/oauth/authorize?state=${state}`),
      exchangeCode: () => Effect.map(Effect.clockWith((clock) => clock.currentTimeMillis), (now) => ({
        accessToken: "ghu_live",
        accessTokenExpiresAt: now + 8 * HOUR,
        refreshToken: "ghr_live",
        refreshTokenExpiresAt: now + 4_000 * HOUR,
      })),
      refresh: () => Effect.fail(new GithubConnectionError({ message: "Not expected." })),
      revoke: (accessToken, scope) => options.failGithub
        ? Effect.fail(new GithubConnectionError({ message: "GitHub did not revoke the grant (HTTP 500)." }))
        : record(`github revoke ${scope} ${accessToken}`),
    })),
    Layer.mock(GithubApi)({
      userIdentity: () => Effect.succeed({ username: "ada", name: "Ada Lovelace", email: "ada@example.com" }),
    }),
  );
  return { calls, deleteUser, layer };
}

const seedSecrets = Effect.gen(function* () {
  const url = yield* startGithubAppUserAuthorization(user.id, "https://multibox.test/cb", "https://multibox.test/dashboard");
  const state = new URL(url).searchParams.get("state")!;
  yield* completeGithubAppUserAuthorization(user, { code: "code-1", state, redirectUri: "https://multibox.test/cb" });
  yield* saveHarnessKey(user.id, "anthropic", "sk-ant-owner");
  yield* saveHarnessKey(otherUser, "anthropic", "sk-ant-other");
  yield* addMcpServer(user.id, { name: "Linear", url: "https://mcp.linear.app/mcp", auth: { kind: "token", token: "lin-owner" } });
  yield* Effect.promise(async () => {
    for (const [scope, key] of [
      ["chatgpt-sign-in", transactionKey(auth)],
      ["chatgpt-device", transactionKey(auth)],
      ["chatgpt-device-start", user.id],
    ]) {
      await fakeVault.createObject({ name: vaultObjectName(scope, key), value: "not json", context: {} });
    }
  });
});

const ownerObjects = () => [
  vaultObjectName("github-app-user", user.id),
  vaultObjectName("harness-keys", user.id),
  vaultObjectName("chatgpt-sign-in", transactionKey(auth)),
  vaultObjectName("chatgpt-device", transactionKey(auth)),
  vaultObjectName("chatgpt-device-start", user.id),
].filter((name) => vaultObjectsByName.has(name));

describe("deleting an account from the web server", () => {
  it.effect("cleans up runs, machines and connections, removes secrets, then deletes Convex data and the WorkOS user", () => {
    const { calls, layer } = harness();
    return Effect.gen(function* () {
      yield* seedSecrets;
      assert.lengthOf(ownerObjects(), 5);

      yield* deleteAccount(auth);

      assert.deepStrictEqual(calls, [
        "query projects:list",
        "trigger list project:project-1",
        "trigger cancel run-of-project:project-1",
        "trigger list project:project-2",
        "trigger cancel run-of-project:project-2",
        "actingAction accountDeletionActions:releaseMachines",
        "github revoke grant ghu_live",
        "actingMutation accountDeletion:start",
        "workos deleteUser user-1",
      ]);
      assert.deepStrictEqual(ownerObjects(), []);
      assert.isFalse([...vaultObjectsByName.values()].some(({ value }) => value.includes("lin-owner") || value.includes("mcp.linear.app")));
      assert.isTrue(vaultObjectsByName.has(vaultObjectName("harness-keys", otherUser)));
    }).pipe(Effect.provide(layer));
  });

  it.effect("does not let failed best-effort cleanup block the deletion", () => {
    const { calls, layer } = harness({ failRuns: true, failMachines: true, failGithub: true });
    return Effect.gen(function* () {
      yield* seedSecrets;

      yield* deleteAccount(auth);

      assert.deepStrictEqual(calls.slice(-2), ["actingMutation accountDeletion:start", "workos deleteUser user-1"]);
      assert.deepStrictEqual(ownerObjects(), []);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps the WorkOS user when Convex cannot start the deletion, so the user can retry", () => {
    const { deleteUser, layer } = harness({ failStart: true });
    return Effect.gen(function* () {
      const failure = yield* Effect.flip(deleteAccount(auth));
      assert.strictEqual(failure._tag, "ConvexCallError");
      assert.strictEqual(deleteUser.mock.calls.length, 0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("succeeds on a retry after the WorkOS user is already gone", () => {
    const { calls, layer } = harness({ userMissing: true });
    return Effect.gen(function* () {
      yield* deleteAccount(auth);
      assert.include(calls, "workos deleteUser user-1");
    }).pipe(Effect.provide(layer));
  });
});
