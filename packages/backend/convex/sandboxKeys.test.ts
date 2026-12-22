import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { vi } from "vite-plus/test";

import { fakeActionCtx } from "./lib/effect.test-helper";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { openApiKey } from "./lib/sandboxKeys";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";
import { apiKey, migrateSailAccountsInternal, remove, save, saveInternal, sealedKeyInternal, status } from "./sandboxKeys";
import { getWorktreeContextInternal } from "./threads";

const SAIL_KEY = "sk_live_abcdefgh1234";
const BOXCOMPUTE_KEY = "bc_live_abcdefgh5678";
const BRUNY_KEY = "abx_abcdefgh9012";
const E2B_KEY = "e2b_abcdefgh3456";
const DAYTONA_KEY = "dtn_abcdefgh7890";
const FREESTYLE_KEY = "Fs-abcdefgh.2468";
const DAYTONA_PERMISSIONS = ["write:sandboxes", "delete:sandboxes", "write:snapshots", "delete:snapshots"];

const functions: Record<string, (ctx: unknown, args: never) => unknown> = {
  "sandboxKeys:saveInternal": handlerOf(saveInternal),
  "sandboxKeys:sealedKeyInternal": handlerOf(sealedKeyInternal),
};

function keyStore(seed: Record<string, Record<string, unknown>[]> = {}) {
  const { db, rows } = fakeDb({ sandboxKeys: [], userSettings: [], sailAccounts: [], ...seed });
  const base = fakeActionCtx((name, args) => functions[name]!({ db }, args as never), "owner");
  const auth = { getUserIdentity: async () => ({ subject: "owner" }) };
  const runAfter = vi.fn(async () => undefined);
  return {
    db,
    auth,
    runAfter,
    ctx: { ...base, auth, scheduler: { runAfter } },
    keys: () => rows("sandboxKeys"),
    defaultBackend: () => rows("userSettings")[0]?.sandboxBackend,
  };
}

const remote = vi.fn<typeof fetch>();

const replyFor = (url: string) => {
  if (url.endsWith("/v1/whoami")) return Response.json({ org_id: "org_1", user_id: null });
  if (url.endsWith("/api/v2/me")) {
    return Response.json({
      account: { email: "dev@example.com", name: "Dev" },
      apiKey: { scopes: ["sandbox:read", "sandbox:create", "sandbox:execute", "sandbox:delete"], workspaceId: null },
    });
  }
  if (url.endsWith("/api-keys/current")) return Response.json({ name: "kael", permissions: DAYTONA_PERMISSIONS });
  return Response.json([]);
};

beforeEach(() => {
  vi.stubEnv("MULTIBOX_ENV_SECRET", "test-secret");
  vi.stubGlobal("fetch", remote);
  remote.mockReset();
  remote.mockImplementation(async (input) => replyFor(new Request(input).url));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("sandbox API keys", () => {
  it("checks each key with its own provider, then keeps only a sealed copy and its last four characters", async () => {
    const store = keyStore();
    await handlerOf(save)(store.ctx, { backend: "sail", apiKey: `  ${SAIL_KEY}\n` });
    await handlerOf(save)(store.ctx, { backend: "boxcompute", apiKey: BOXCOMPUTE_KEY });
    await handlerOf(save)(store.ctx, { backend: "bruny", apiKey: BRUNY_KEY });
    await handlerOf(save)(store.ctx, { backend: "e2b", apiKey: E2B_KEY });
    await handlerOf(save)(store.ctx, { backend: "daytona", apiKey: DAYTONA_KEY });
    await handlerOf(save)(store.ctx, { backend: "freestyle", apiKey: FREESTYLE_KEY });

    const calls = remote.mock.calls.map(([url, init]) => ({ url: new Request(url).url, headers: new Headers(init?.headers) }));
    expect(calls.map(({ url }) => url)).toEqual([
      "https://sailbox-api.sailresearch.com/v1/whoami",
      "https://api.boxcompute.ai/api/v2/me",
      "https://app.bruny.dev/e2b-api/v2/sandboxes?limit=1",
      "https://api.e2b.app/v2/sandboxes?limit=1",
      "https://app.daytona.io/api/api-keys/current",
      "https://api.freestyle.sh/v5/vms?limit=1",
    ]);
    expect(calls[0]?.headers.get("authorization")).toBe(`Bearer ${SAIL_KEY}`);
    expect(calls[1]?.headers.get("authorization")).toBe(`Bearer ${BOXCOMPUTE_KEY}`);
    expect(calls[2]?.headers.get("x-api-key")).toBe(BRUNY_KEY);
    expect(calls[3]?.headers.get("x-api-key")).toBe(E2B_KEY);
    expect(calls[4]?.headers.get("authorization")).toBe(`Bearer ${DAYTONA_KEY}`);
    expect(calls[5]?.headers.get("authorization")).toBe(`Bearer ${FREESTYLE_KEY}`);
    expect(JSON.stringify(store.keys())).not.toMatch(/sk_live|bc_live|abx_|e2b_|dtn_|Fs-/);
    expect(await handlerOf(status)({ db: store.db, auth: store.auth } as never, {})).toEqual({
      sail: { connected: true, keyHint: "1234", account: "org_1" },
      boxcompute: { connected: true, keyHint: "5678", account: "dev@example.com" },
      bruny: { connected: true, keyHint: "9012", account: "" },
      e2b: { connected: true, keyHint: "3456", account: "" },
      daytona: { connected: true, keyHint: "7890", account: "kael" },
      freestyle: { connected: true, keyHint: "2468", account: "" },
    });
    expect(store.runAfter).toHaveBeenCalledTimes(1);
  });

  it("names the permissions a Daytona key is missing", async () => {
    const store = keyStore();
    remote.mockResolvedValueOnce(Response.json({ name: "read only", permissions: ["write:sandboxes"] }));
    await expect(handlerOf(save)(store.ctx, { backend: "daytona", apiKey: DAYTONA_KEY })).rejects.toMatchObject({
      data: { code: "SANDBOX_KEY_REJECTED", message: expect.stringContaining("delete:sandboxes, write:snapshots, delete:snapshots") },
    });
    expect(store.keys()).toEqual([]);
  });

  it("makes the first saved key's backend the default and falls back to Boat when that key goes", async () => {
    const store = keyStore();
    await handlerOf(save)(store.ctx, { backend: "bruny", apiKey: BRUNY_KEY });
    await handlerOf(save)(store.ctx, { backend: "boxcompute", apiKey: BOXCOMPUTE_KEY });
    expect(store.defaultBackend()).toBe("bruny");

    await handlerOf(remove)({ db: store.db, auth: store.auth } as never, { backend: "boxcompute" });
    expect(store.defaultBackend()).toBe("bruny");
    await handlerOf(remove)({ db: store.db, auth: store.auth } as never, { backend: "bruny" });
    expect(store.defaultBackend()).toBe("boat");
    expect(store.keys()).toEqual([]);
  });

  it("refuses a key its provider rejects, a key for another provider without asking anyone, and a BoxCompute key without sandbox scopes", async () => {
    const store = keyStore();
    remote.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    await expect(handlerOf(save)(store.ctx, { backend: "sail", apiKey: SAIL_KEY })).rejects.toMatchObject({ data: { code: "SANDBOX_KEY_REJECTED" } });
    await expect(handlerOf(save)(store.ctx, { backend: "bruny", apiKey: SAIL_KEY })).rejects.toMatchObject({ data: { code: "SANDBOX_KEY_INVALID" } });
    remote.mockResolvedValueOnce(Response.json({ account: { email: null, name: null }, apiKey: { scopes: ["sandbox:read"] } }));
    await expect(handlerOf(save)(store.ctx, { backend: "boxcompute", apiKey: BOXCOMPUTE_KEY })).rejects.toMatchObject({
      data: { code: "SANDBOX_KEY_REJECTED", message: expect.stringContaining("sandbox:create") },
    });
    remote.mockResolvedValueOnce(new Response("down", { status: 503 }));
    await expect(handlerOf(save)(store.ctx, { backend: "bruny", apiKey: BRUNY_KEY })).rejects.toMatchObject({ data: { code: "SANDBOX_KEY_UNVERIFIED" } });
    expect(remote).toHaveBeenCalledTimes(3);
    expect(store.keys()).toEqual([]);
  });

  it("gives a key only to Kael's own server acting for its owner, never to a browser session", async () => {
    const owner = keyStore();
    await handlerOf(save)(owner.ctx, { backend: "boxcompute", apiKey: BOXCOMPUTE_KEY });
    const asServer = (identity: Record<string, string>) => ({ ...owner.ctx, auth: { getUserIdentity: async () => identity } });

    expect(await handlerOf(apiKey)(asServer({ issuer: MULTIBOX_SERVER_ISSUER, subject: "owner" }), { backend: "boxcompute" })).toBe(BOXCOMPUTE_KEY);
    expect(await handlerOf(apiKey)(asServer({ issuer: MULTIBOX_SERVER_ISSUER, subject: "owner" }), { backend: "bruny" })).toBeNull();
    expect(await handlerOf(apiKey)(asServer({ issuer: MULTIBOX_SERVER_ISSUER, subject: "someone-else" }), { backend: "boxcompute" })).toBeNull();
    await expect(handlerOf(apiKey)(asServer({ issuer: "https://api.workos.com/", subject: "owner" }), { backend: "boxcompute" }))
      .rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    await expect(handlerOf(apiKey)(asServer({ issuer: MULTIBOX_SERVER_ISSUER, subject: MULTIBOX_SERVER_SUBJECT }), { backend: "boxcompute" }))
      .rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
  });

  it.effect("seals each key to its owner and its provider, so a copied row opens for no one else", () => Effect.gen(function* () {
    const store = keyStore();
    yield* Effect.promise(async () => {
      await handlerOf(save)(store.ctx, { backend: "bruny", apiKey: BRUNY_KEY });
    });
    const sealed = String(store.keys()[0]?.sealedKey);
    expect(yield* openApiKey("bruny", sealed, "owner")).toBe(BRUNY_KEY);
    expect(Exit.isFailure(yield* Effect.exit(openApiKey("bruny", sealed, "someone-else")))).toBe(true);
    expect(Exit.isFailure(yield* Effect.exit(openApiKey("boxcompute", sealed, "owner")))).toBe(true);
  }));

  it("moves saved Sail accounts into the shared store, where their sealed keys still open, and makes Sail their default", async () => {
    const seeded = keyStore();
    await handlerOf(save)(seeded.ctx, { backend: "sail", apiKey: SAIL_KEY });
    const sealedKey = String(seeded.keys()[0]?.sealedKey);

    const store = keyStore({ sailAccounts: [{ authorId: "owner", sealedKey, keyHint: "1234", orgId: "org_1", updatedAt: 1 }] });
    expect(await handlerOf(migrateSailAccountsInternal)({ db: store.db } as never, {})).toEqual({ moved: 1, remaining: false });
    expect(store.keys()).toMatchObject([{ authorId: "owner", backend: "sail", keyHint: "1234", account: "org_1" }]);
    expect(store.defaultBackend()).toBe("sail");
    expect(await handlerOf(apiKey)({ ...store.ctx, auth: { getUserIdentity: async () => ({ issuer: MULTIBOX_SERVER_ISSUER, subject: "owner" }) } }, { backend: "sail" }))
      .toBe(SAIL_KEY);
  });

  it("starts new machines on a connected provider when the chosen one is not connected", async () => {
    const chosen = async (seed: Parameters<typeof keyStore>[0]) => {
      const { db } = keyStore({
        boatAccounts: [],
        projects: [{ projectId: "project-1", authorId: "owner" }],
        threads: [{ threadId: "thread-1", projectId: "project-1", authorId: "owner" }],
        ...seed,
      });
      const context = await handlerOf(getWorktreeContextInternal)({ db } as never, { authorId: "owner", projectId: "project-1", threadId: "thread-1" });
      return (context as { sandboxBackend: string }).sandboxBackend;
    };
    const daytona = { authorId: "owner", backend: "daytona" };
    const settings = [{ authorId: "owner", sandboxBackend: "e2b" }];
    expect(await chosen({})).toBe("boat");
    expect(await chosen({ sandboxKeys: [daytona] })).toBe("daytona");
    expect(await chosen({ sandboxKeys: [daytona], boatAccounts: [{ authorId: "owner", tokens: {} }] })).toBe("boat");
    expect(await chosen({ sandboxKeys: [daytona], userSettings: settings })).toBe("daytona");
    expect(await chosen({ sandboxKeys: [daytona, { ...daytona, backend: "e2b" }], userSettings: settings })).toBe("e2b");
  });
});
