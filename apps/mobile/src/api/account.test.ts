import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { vi } from "vite-plus/test";

import { SESSION_KEY } from "../auth/Session";
import type { FakeHandler, FakeRequest } from "../testing/fakeWeb";
import { authState, layerTestSession, restored, sessionJson, TestKeychain } from "../testing/session";
import { deleteAccount } from "./account";
import { WebApi } from "./WebApi";

vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-web-browser", () => ({}));

const signedIn = (reply: (request: FakeRequest) => Response) => {
  const keychain = new TestKeychain();
  keychain.items.set(SESSION_KEY, JSON.stringify(sessionJson("a")));
  const requests: FakeRequest[] = [];
  const handler: FakeHandler = (request) => Effect.sync(() => {
    requests.push(request);
    return reply(request);
  });
  const layer = WebApi.layer.pipe(Layer.provideMerge(layerTestSession({ keychain, handler })));
  return { keychain, requests, layer };
};

describe("deleteAccount", () => {
  it.effect("sends the confirmation, then forgets the session without asking the server to revoke it", () => {
    const { keychain, requests, layer } = signedIn(() => Response.json({ deleted: true }));
    return Effect.gen(function* () {
      yield* restored;
      yield* deleteAccount("delete my account");

      assert.deepStrictEqual(requests.map(({ method, url, body, headers }) => ({ method, path: url.pathname, body, authorization: headers.authorization })), [
        { method: "DELETE", path: "/api/account", body: { confirmation: "delete my account" }, authorization: "Bearer access-token-a" },
      ]);
      const state = yield* authState;
      assert.isNull(state.session);
      assert.isNull(state.error);
      assert.isUndefined(keychain.storedSession());
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps the user signed in when the server refuses", () => {
    const { keychain, layer } = signedIn(() =>
      Response.json({ code: "NOT_CONFIRMED", error: "Type \"delete my account\" to delete your account." }, { status: 400 }));
    return Effect.gen(function* () {
      yield* restored;
      const error = yield* Effect.flip(deleteAccount("delete"));

      assert.strictEqual(error.message, "Type \"delete my account\" to delete your account.");
      assert.strictEqual((yield* authState).session?.user.id, "user-a");
      assert.isDefined(keychain.storedSession());
    }).pipe(Effect.provide(layer));
  });
});
