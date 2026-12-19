import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { vi } from "vite-plus/test";

import { openSailKey } from "./lib/sailKey";
import { fakeActionCtx } from "./lib/effect.test-helper";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";
import { apiKey, remove, save, saveInternal, sealedKeyInternal, status } from "./sailAccounts";

const KEY = "sk_live_abcdefgh1234";

const functions: Record<string, (ctx: unknown, args: never) => unknown> = {
  "sailAccounts:saveInternal": handlerOf(saveInternal),
  "sailAccounts:sealedKeyInternal": handlerOf(sealedKeyInternal),
};

function sailStore(identity: Record<string, string> | null = { subject: "owner" }) {
  const { db, rows } = fakeDb({ sailAccounts: [] });
  const base = fakeActionCtx((name, args) => functions[name]!({ db }, args as never), "owner");
  const auth = { getUserIdentity: async () => identity };
  return { db, auth, ctx: { ...base, auth }, account: () => rows("sailAccounts")[0] };
}

const whoami = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("MULTIBOX_ENV_SECRET", "test-secret");
  vi.stubGlobal("fetch", whoami);
  whoami.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Sail API keys", () => {
  it("checks a key with Sail, then keeps only a sealed copy and its last four characters", async () => {
    whoami.mockResolvedValue(Response.json({ org_id: "org_1", user_id: null }));
    const store = sailStore();
    await handlerOf(save)(store.ctx, { apiKey: `  ${KEY}\n` });

    const [url, init] = whoami.mock.calls[0] ?? [];
    expect(url).toBe("https://sailbox-api.sailresearch.com/v1/whoami");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${KEY}`);
    const account = store.account();
    expect(account).toMatchObject({ authorId: "owner", keyHint: "1234", orgId: "org_1" });
    expect(JSON.stringify(account)).not.toContain(KEY);
    expect(await handlerOf(status)({ db: store.db, auth: store.auth } as never, {})).toEqual({ connected: true, keyHint: "1234", orgId: "org_1" });
  });

  it("refuses a key Sail rejects, and one that is not a Sail key without asking Sail", async () => {
    whoami.mockResolvedValue(new Response("{}", { status: 401 }));
    const store = sailStore();
    await expect(handlerOf(save)(store.ctx, { apiKey: KEY })).rejects.toMatchObject({ data: { code: "SAIL_KEY_REJECTED" } });
    await expect(handlerOf(save)(store.ctx, { apiKey: "not-a-key" })).rejects.toMatchObject({ data: { code: "SAIL_KEY_INVALID" } });
    expect(whoami).toHaveBeenCalledTimes(1);
    expect(store.account()).toBeUndefined();
  });

  it("gives the key only to Multibox's own server acting for its owner, never to a browser session", async () => {
    whoami.mockResolvedValue(Response.json({ org_id: "org_1" }));
    const owner = sailStore();
    await handlerOf(save)(owner.ctx, { apiKey: KEY });
    const asServer = (identity: Record<string, string>) => ({ ...owner.ctx, auth: { getUserIdentity: async () => identity } });

    expect(await handlerOf(apiKey)(asServer({ issuer: MULTIBOX_SERVER_ISSUER, subject: "owner" }), {})).toBe(KEY);
    expect(await handlerOf(apiKey)(asServer({ issuer: MULTIBOX_SERVER_ISSUER, subject: "someone-else" }), {})).toBeNull();
    await expect(handlerOf(apiKey)(asServer({ issuer: "https://api.workos.com/", subject: "owner" }), {})).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    await expect(handlerOf(apiKey)(asServer({ issuer: MULTIBOX_SERVER_ISSUER, subject: MULTIBOX_SERVER_SUBJECT }), {})).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
  });

  it.effect("seals each key to its owner, so a copied row opens for no one else", () => Effect.gen(function* () {
    whoami.mockResolvedValue(Response.json({ org_id: "org_1" }));
    const store = sailStore();
    yield* Effect.promise(async () => {
      await handlerOf(save)(store.ctx, { apiKey: KEY });
    });
    const sealed = String(store.account()?.sealedKey);
    expect(yield* openSailKey(sealed, "owner")).toBe(KEY);
    expect(Exit.isFailure(yield* Effect.exit(openSailKey(sealed, "someone-else")))).toBe(true);
  }));

  it("forgets the key", async () => {
    whoami.mockResolvedValue(Response.json({ org_id: "org_1" }));
    const store = sailStore();
    await handlerOf(save)(store.ctx, { apiKey: KEY });
    await handlerOf(remove)({ db: store.db, auth: store.auth } as never, {});
    expect(store.account()).toBeUndefined();
  });
});
