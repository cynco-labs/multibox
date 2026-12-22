import { vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));

import { createHash } from "node:crypto";

import { it } from "@effect/vitest";
import { Effect, Fiber, Layer, Redacted } from "effect";
import { TestClock } from "effect/testing";
import { beforeEach, describe, expect } from "vite-plus/test";

import { connectMcpServer } from "./mcp-client-server";
import { McpHttp } from "./mcp-http-server";
import { fakeMcpServer, fakeNetwork } from "./mcp-network.fake";
import { finishMcpSignIn, mcpAccessToken, startMcpSignIn } from "./mcp-oauth-server";
import { addMcpServer, mcpServer, readMcpSecret, removeMcpServer } from "./mcp-store-server";
import type { WorkOSAuth } from "./workos-session";
import { fakeWorkOSLayer, resetFakeVault, vaultObjectsByName } from "./workos-vault-store.fake";

beforeEach(resetFakeVault);

const ORIGIN = "https://kael.example.com";
const ISSUER = "https://auth.example.com";
const MCP = "https://mcp.example.com/mcp";

const session = (userId: string, sessionId: string) =>
  ({ user: { id: userId }, sessionId, accessToken: Redacted.make("workos") }) as WorkOSAuth;
const owner = session("user-1", "session-1");

function world(metadata: Record<string, unknown> = {}) {
  const state = { valid: "", issued: 0, verifiers: [] as string[], refresh: "ok" as "ok" | "invalid_grant" | "down" };
  const issue = () => {
    state.issued += 1;
    state.valid = `access-token-${state.issued}`;
    return Response.json({ access_token: state.valid, token_type: "Bearer", expires_in: 3_600, refresh_token: `refresh-token-${state.issued}` });
  };
  const mcp = fakeMcpServer({
    tools: [{ name: "search" }],
    accepts: (authorization) => state.valid !== "" && authorization === `Bearer ${state.valid}`,
    challenge: `Bearer resource_metadata="https://mcp.example.com/.well-known/custom", scope="read write"`,
  });
  const network = fakeNetwork({
    "mcp.example.com": (request) => new URL(request.url).pathname === "/.well-known/custom"
      ? Response.json({ resource: MCP, authorization_servers: [ISSUER] })
      : mcp(request),
    "auth.example.com": async (request) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/.well-known/oauth-authorization-server") {
        return Response.json({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
          registration_endpoint: `${ISSUER}/register`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          ...metadata,
        });
      }
      if (pathname === "/register") return Response.json({ ...await request.json() as object, client_id: "client-1" }, { status: 201 });
      if (pathname !== "/token") return new Response(null, { status: 404 });
      const form = new URLSearchParams(await request.text());
      if (form.get("grant_type") === "authorization_code") {
        state.verifiers.push(form.get("code_verifier") ?? "");
        return issue();
      }
      if (state.refresh === "down") return new Response("down", { status: 503 });
      return state.refresh === "ok" ? issue() : Response.json({ error: "invalid_grant" }, { status: 400 });
    },
  });
  const paths = () => network.requests.map(({ url }) => new URL(url).pathname);
  return { state, network, paths, layer: Layer.merge(McpHttp.layerFrom(network.send), fakeWorkOSLayer) };
}

const addServer = addMcpServer("user-1", { name: "Search", url: MCP, auth: { kind: "oauth" } });

const begin = Effect.fnUntraced(function* () {
  const id = yield* addServer;
  const url = new URL(yield* startMcpSignIn(owner, id, ORIGIN));
  return { id, url, state: url.searchParams.get("state")! };
});

const connect = Effect.fnUntraced(function* () {
  const { id, state } = yield* begin();
  yield* finishMcpSignIn(owner, new URLSearchParams({ code: "code-1", state }));
  return yield* mcpServer("user-1", id);
});

describe("signing in to an MCP server", () => {
  it.effect("discovers the authorization server, registers, uses PKCE, and stores the tokens for that user only", () => {
    const { state, layer, network } = world();
    return Effect.gen(function* () {
      const { id, url, state: sent } = yield* begin();
      expect(url.origin + url.pathname).toBe(`${ISSUER}/authorize`);
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        client_id: "client-1", redirect_uri: `${ORIGIN}/api/mcp/callback`, code_challenge_method: "S256", resource: MCP, scope: "read write",
      });
      yield* finishMcpSignIn(owner, new URLSearchParams({ code: "code-1", state: sent }));
      expect(createHash("sha256").update(state.verifiers[0]!).digest("base64url")).toBe(url.searchParams.get("code_challenge"));
      const secret = yield* readMcpSecret("user-1", id);
      expect(secret?.oauth?.tokens).toMatchObject({ access_token: "access-token-1", refresh_token: "refresh-token-1" });
      expect(secret).not.toHaveProperty("attempt");
      const { tools } = yield* connectMcpServer("user-1", yield* mcpServer("user-1", id));
      expect(tools.map(({ name }) => name)).toEqual(["search"]);
      expect(network.requests.filter(({ url: to }) => to.startsWith(ISSUER)).some(({ headers }) => headers.get("authorization")?.includes("access-token"))).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(layer));
  });

  it.effect("finishes only for the user and session that started it, once, and before it expires", () => {
    const { layer, paths } = world();
    return Effect.gen(function* () {
      const { id, state } = yield* begin();
      const finish = (auth: WorkOSAuth, sent: string) => Effect.flip(finishMcpSignIn(auth, new URLSearchParams({ code: "code-1", state: sent })));
      const expired = { _tag: "McpSignInError", outcome: "expired" };
      expect(yield* finish(session("user-2", "session-1"), state)).toMatchObject(expired);
      expect(yield* finish(session("user-1", "session-2"), state)).toMatchObject(expired);
      expect(yield* finish(owner, `${id}.forged`)).toMatchObject(expired);
      expect(yield* finish(owner, "")).toMatchObject(expired);
      expect(paths()).not.toContain("/token");
      yield* finishMcpSignIn(owner, new URLSearchParams({ code: "code-1", state }));
      expect(yield* finish(owner, state)).toMatchObject(expired);

      const second = new URL(yield* startMcpSignIn(owner, id, ORIGIN)).searchParams.get("state")!;
      yield* TestClock.adjust("16 minutes");
      expect(yield* finish(owner, second)).toMatchObject(expired);
      expect(paths().filter((path) => path === "/token")).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("checks which authorization server answered before it believes the answer", () => {
    const { layer, paths } = world({ authorization_response_iss_parameter_supported: true });
    return Effect.gen(function* () {
      const id = yield* addServer;
      const answer = Effect.fnUntraced(function* (params: Record<string, string>) {
        const state = new URL(yield* startMcpSignIn(owner, id, ORIGIN)).searchParams.get("state")!;
        return yield* finishMcpSignIn(owner, new URLSearchParams({ state, ...params }));
      });
      expect(yield* Effect.flip(answer({ code: "code-1" }))).toMatchObject({ outcome: "failed" });
      expect(yield* Effect.flip(answer({ code: "code-1", iss: "https://evil.example.com" }))).toMatchObject({ outcome: "failed" });
      expect(yield* Effect.flip(answer({ error: "access_denied", iss: ISSUER }))).toMatchObject({ outcome: "declined" });
      expect(paths()).not.toContain("/token");
      yield* answer({ code: "code-1", iss: ISSUER });
    }).pipe(Effect.provide(layer));
  });

  it.effect("names itself by its published document where the server accepts one", () => {
    const { layer, paths } = world({ client_id_metadata_document_supported: true });
    return Effect.gen(function* () {
      const { url, state } = yield* begin();
      expect(url.searchParams.get("client_id")).toBe(`${ORIGIN}/api/mcp/client`);
      expect(paths()).not.toContain("/register");
      yield* finishMcpSignIn(owner, new URLSearchParams({ code: "code-1", state }));
    }).pipe(Effect.provide(layer));
  });

  it.effect("says so when the server lets no new app sign in", () => {
    const { layer } = world({ registration_endpoint: undefined });
    return Effect.gen(function* () {
      expect(yield* Effect.flip(begin())).toMatchObject({ outcome: "unsupported" });
    }).pipe(Effect.provide(layer));
  });

  it.effect("does not follow a server's metadata to a private address", () => {
    const { layer, network } = world({ registration_endpoint: "https://169.254.169.254/register", token_endpoint: "https://10.0.0.1/token" });
    return Effect.gen(function* () {
      expect(yield* Effect.flip(begin())).toMatchObject({ outcome: "failed" });
      expect(network.requests.every(({ url }) => new URL(url).host.endsWith(".example.com"))).toBe(true);
    }).pipe(Effect.provide(layer));
  });
});

describe("refreshing an MCP server's access", () => {
  it.effect("happens once when several turns find the token expired", () => {
    const { layer, state } = world();
    return Effect.gen(function* () {
      const server = yield* connect();
      yield* TestClock.adjust("2 hours");
      const waiting = yield* Effect.forkChild(Effect.all(Array.from({ length: 3 }, () => mcpAccessToken("user-1", server)), { concurrency: "unbounded" }));
      yield* Effect.promise(() => vi.waitFor(() => expect(state.issued).toBe(2)));
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)));
      yield* TestClock.adjust("1 second");
      expect(yield* Fiber.join(waiting)).toEqual(["access-token-2", "access-token-2", "access-token-2"]);
      expect(state.issued).toBe(2);
      expect((yield* readMcpSecret("user-1", server.id))?.oauth).not.toHaveProperty("refreshingUntil");
    }).pipe(Effect.provide(layer));
  });

  it.live("happens when the server refuses a token that has not expired", () => {
    const { layer, state } = world();
    return Effect.gen(function* () {
      const server = yield* connect();
      state.valid = "revoked-by-the-server";
      const { tools } = yield* connectMcpServer("user-1", server);
      expect(tools).toHaveLength(1);
      expect(state.issued).toBe(2);
    }).pipe(Effect.scoped, Effect.provide(layer));
  });

  it.effect("asks for a new sign-in once the refresh token is refused, and keeps it through an outage", () => {
    const { layer, state, paths } = world();
    return Effect.gen(function* () {
      const server = yield* connect();
      yield* TestClock.adjust("2 hours");
      state.refresh = "down";
      expect(yield* Effect.flip(mcpAccessToken("user-1", server))).toMatchObject({ reason: "unreachable" });
      expect((yield* readMcpSecret("user-1", server.id))?.oauth?.tokens?.refresh_token).toBe("refresh-token-1");
      state.refresh = "invalid_grant";
      expect(yield* Effect.flip(mcpAccessToken("user-1", server))).toMatchObject({ reason: "sign-in" });
      expect((yield* readMcpSecret("user-1", server.id))?.oauth).not.toHaveProperty("tokens");
      const asked = paths().length;
      expect(yield* Effect.flip(mcpAccessToken("user-1", server))).toMatchObject({ reason: "sign-in" });
      expect(paths()).toHaveLength(asked);
    }).pipe(Effect.provide(layer));
  });

  it.effect("does not bring back a server removed while it ran", () => {
    const { layer, network } = world();
    return Effect.gen(function* () {
      const server = yield* connect();
      yield* TestClock.adjust("2 hours");
      const send = network.send;
      const removing = McpHttp.layerFrom(async (url, init) => {
        const response = await send(url, init);
        if (url.endsWith("/token")) await Effect.runPromise(removeMcpServer("user-1", server.id).pipe(Effect.provide(fakeWorkOSLayer)));
        return response;
      });
      expect(yield* Effect.flip(mcpAccessToken("user-1", server).pipe(Effect.provide(removing)))).toMatchObject({ reason: "sign-in" });
      expect([...vaultObjectsByName.values()].map(({ value }) => value).join()).not.toContain("refresh-token");
    }).pipe(Effect.provide(layer));
  });
});
