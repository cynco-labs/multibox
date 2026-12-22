import { ConfigProvider, Effect, Redacted } from "effect";
import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));
const convex = vi.hoisted(() => ({ thread: undefined as unknown, reads: 0 }));
vi.mock("convex/nextjs", () => ({
  fetchQuery: async () => {
    convex.reads += 1;
    return convex.thread;
  },
}));
vi.mock("#/lib/server-runtime", async () => {
  const { ManagedRuntime } = await import("effect");
  const { fakeWorkOSLayer } = await import("./workos-vault-store.fake");
  return { ServerRuntime: ManagedRuntime.make(fakeWorkOSLayer) };
});

import { readHarnessKeys, saveHarnessKey, updateChatGPT } from "./harness-keys-server";
import { type ModelGrant, modelProxyUrl, signModelGrant, verifyModelGrant } from "./model-proxy-grant";
import { proxyModelRequest } from "./model-proxy-server";
import { signServerToken } from "./server-token";
import { fakeWorkOSLayer, resetFakeVault } from "./workos-vault-store.fake";

const running = { run: { status: "running", runId: "run-1", assistantMessageId: "message-1" } };
let turn = 0;
const grant = (overrides: Partial<ModelGrant> = {}): ModelGrant =>
  ({ sub: "user-1", provider: "anthropic", thread: `thread-${turn}`, message: "message-1", ...overrides });
const sign = (overrides?: Partial<ModelGrant>) => Effect.runPromise(signModelGrant(grant(overrides)));

const upstream = vi.fn<typeof fetch>();
const sentTo = (index = 0) => {
  const [url, init] = upstream.mock.calls[index]!;
  return { url: url instanceof Request ? url.url : url.toString(), headers: new Headers(init?.headers), body: init?.body };
};

const ask = (path: string, headers: Record<string, string>, init: RequestInit = {}) => proxyModelRequest(new Request(`https://kael.test/api/model-proxy/${path}`, {
  method: "POST",
  body: JSON.stringify({ model: "m" }),
  ...init,
  headers: { "content-type": "application/json", ...headers },
}));

beforeAll(async () => {
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  vi.stubEnv("MULTIBOX_SERVER_JWT_PRIVATE_KEY", await exportPKCS8(privateKey));
  vi.stubEnv("VITE_CONVEX_URL", "https://convex.test");
  vi.stubGlobal("fetch", upstream);
});

beforeEach(async () => {
  turn += 1;
  resetFakeVault();
  convex.thread = running;
  convex.reads = 0;
  upstream.mockReset();
  upstream.mockImplementation(async () => new Response("data: hi\n\n", { headers: { "content-type": "text/event-stream", "set-cookie": "a=b" } }));
  await Effect.runPromise(Effect.all([
    saveHarnessKey("user-1", "anthropic", "sk-ant-real"),
    saveHarnessKey("user-1", "openai", "sk-real"),
    saveHarnessKey("user-1", "google", "AIza-real"),
  ]).pipe(Effect.provide(fakeWorkOSLayer)));
});

afterEach(() => {
  vi.stubEnv("AI_GATEWAY_URL", "");
});

describe("model proxy", () => {
  it("swaps the turn's token for the owner's key and streams the answer back", async () => {
    const response = await ask("anthropic/v1/messages?beta=true", {
      "x-api-key": await sign(),
      "anthropic-beta": "tools-1",
      cookie: "session=1",
      "cf-connecting-ip": "1.2.3.4",
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("data: hi\n\n");
    expect(response.headers.get("set-cookie")).toBeNull();
    const { url, headers, body } = sentTo();
    expect(url).toBe("https://api.anthropic.com/v1/messages?beta=true");
    expect(headers.get("x-api-key")).toBe("sk-ant-real");
    expect(headers.get("anthropic-beta")).toBe("tools-1");
    expect(headers.get("cookie")).toBeNull();
    expect(headers.get("cf-connecting-ip")).toBeNull();
    expect(body).toBe(JSON.stringify({ model: "m" }));
  });

  it("speaks each provider's own authentication", async () => {
    await ask("openai/v1/responses", { authorization: `Bearer ${await sign({ provider: "openai" })}` });
    expect(sentTo(0)).toMatchObject({ url: "https://api.openai.com/v1/responses" });
    expect(sentTo(0).headers.get("authorization")).toBe("Bearer sk-real");
    const token = await sign({ provider: "google" });
    await ask(`google/v1beta/models/gemini-3-pro:streamGenerateContent?alt=sse&key=${token}`, { "x-goog-api-key": token });
    expect(sentTo(1).url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro:streamGenerateContent?alt=sse");
    expect(sentTo(1).headers.get("x-goog-api-key")).toBe("AIza-real");
  });

  it("goes through the AI Gateway when one is configured", async () => {
    vi.stubEnv("AI_GATEWAY_URL", "https://gateway.test/acct/kael/");
    await ask("anthropic/v1/messages", { "x-api-key": await sign() });
    expect(sentTo().url).toBe("https://gateway.test/acct/kael/anthropic/v1/messages");
    expect(sentTo().headers.get("cf-aig-skip-cache")).toBe("true");
  });

  it("checks the turn once for requests close together", async () => {
    const token = await sign();
    await ask("anthropic/v1/messages", { "x-api-key": token });
    await ask("anthropic/v1/messages", { "x-api-key": token });
    expect(convex.reads).toBe(1);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the thread is idle", { run: undefined }],
    ["another turn is running", { run: { ...running.run, assistantMessageId: "message-2" } }],
    ["the user stopped the turn", { run: { ...running.run, stopped: true } }],
    ["the thread is gone", null],
  ])("refuses the key when %s", async (_name, thread) => {
    convex.thread = thread;
    const response = await ask("anthropic/v1/messages", { "x-api-key": await sign() });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { message: expect.stringContaining("turn has ended") } });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses tokens it did not make for this", async () => {
    const serverToken = await Effect.runPromise(signServerToken("user-1"));
    for (const token of ["nonsense", Redacted.value(serverToken)]) {
      expect((await ask("anthropic/v1/messages", { "x-api-key": token })).status).toBe(401);
    }
    expect((await ask("anthropic/v1/messages", {})).status).toBe(401);
    expect((await ask("openai/v1/responses", { authorization: `Bearer ${await sign()}` })).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("passes on only model calls", async () => {
    const token = await sign();
    for (const path of ["anthropic/v1/organizations/api_keys", "anthropic/v1/files", "openai/v1/files", "anthropic/v1/messages/../files", "anthropic/messages", "other/v1/messages"]) {
      expect((await ask(path, { "x-api-key": token })).status, path).toBe(404);
    }
    expect((await ask("anthropic/v1/messages", { "x-api-key": token }, { method: "GET", body: undefined })).status).toBe(404);
    expect((await ask("anthropic/v1/models", { "x-api-key": token }, { method: "GET", body: undefined })).status).toBe(200);
  });

  it("says which key is missing", async () => {
    const response = await ask("xai/v1/responses", { authorization: `Bearer ${await sign({ provider: "xai" })}` });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { message: expect.stringContaining("xAI API key") } });
  });

  it("returns a provider's own errors unchanged", async () => {
    upstream.mockResolvedValue(Response.json({ error: { message: "overloaded" } }, { status: 529 }));
    const response = await ask("anthropic/v1/messages", { "x-api-key": await sign() });
    expect(response.status).toBe(529);
    expect(await response.json()).toEqual({ error: { message: "overloaded" } });
  });

  it("runs on the ChatGPT plan and pauses it at its limit", async () => {
    const session = { id: "plan-1", clientId: "app_EMoamEEZ73f0CkXaXp7hrann", subject: "s", codexAccountId: "account-1", accessToken: "plan-token", refreshToken: "r", expiresAt: Date.now() + 3_600_000 };
    await Effect.runPromise(updateChatGPT("user-1", () => Effect.succeed(session)).pipe(Effect.provide(fakeWorkOSLayer)));
    const headers = { authorization: `Bearer ${await sign({ provider: "openai", chatgpt: "plan-1" })}` };
    expect((await ask("openai/v1/responses", headers)).status).toBe(200);
    const { url, headers: sent, body } = sentTo();
    expect(url).toContain("https://chatgpt.com/backend-api/codex/responses");
    expect(sent.get("authorization")).toBe("Bearer plan-token");
    expect(sent.get("chatgpt-account-id")).toBe("account-1");
    expect(JSON.parse(typeof body === "string" ? body : "{}")).toMatchObject({ model: "m", store: false });

    upstream.mockResolvedValue(Response.json({ error: { type: "usage_limit_reached" } }, { status: 429 }));
    expect((await ask("openai/v1/responses", headers)).status).toBe(403);
    const keys = await Effect.runPromise(readHarnessKeys("user-1").pipe(Effect.provide(fakeWorkOSLayer)));
    expect(keys.chatgpt?.limitReached).toBe(true);
  });
});

describe("model grants", () => {
  it("round-trips the turn it was made for", async () => {
    const full = grant({ org_id: "org-1", chatgpt: "plan-1" });
    expect(await Effect.runPromise(verifyModelGrant(await Effect.runPromise(signModelGrant(full))))).toEqual(full);
  });

  it.each([
    ["https://kael.test/callback", "https://kael.test/api/model-proxy"],
    ["http://localhost:3001/callback", undefined],
    ["https://127.0.0.1/callback", undefined],
    ["", undefined],
  ])("finds the address a sandbox can reach from %s", async (callback, expected) => {
    const config = ConfigProvider.layer(ConfigProvider.fromUnknown({ WORKOS_REDIRECT_URI: callback }));
    expect(await Effect.runPromise(modelProxyUrl.pipe(Effect.provide(config)))).toBe(expected);
  });
});
