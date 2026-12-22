import { vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));

import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { beforeEach, describe, expect } from "vite-plus/test";

import { MAX_MCP_SERVERS } from "./mcp-servers";
import {
  AddMcpServer, addMcpServer, forgetMcpServers, readMcpSecret, readMcpServers, removeMcpServer, saveMcpSecret, updateMcpServer,
} from "./mcp-store-server";
import { fakeVault, fakeWorkOSLayer, resetFakeVault, vaultObjectsByName } from "./workos-vault-store.fake";

beforeEach(resetFakeVault);

const input = (value: unknown) => Schema.decodeUnknownSync(AddMcpServer)(value);
const linear = input({ name: "Linear", url: "https://mcp.linear.app/mcp", auth: { kind: "token", token: "Bearer lin_secret_1" } });

describe("MCP servers", () => {
  it.effect("keeps the credential out of the list the browser reads", () => Effect.gen(function* () {
    const id = yield* addMcpServer("user-1", linear);
    const servers = yield* readMcpServers("user-1");
    expect(servers).toEqual([{ id, name: "Linear", slug: "linear", url: "https://mcp.linear.app/mcp", auth: "token", enabled: true }]);
    expect(JSON.stringify(servers)).not.toContain("lin_secret_1");
    expect(yield* readMcpSecret("user-1", id)).toEqual({ header: { name: "Authorization", value: "Bearer lin_secret_1" } });
    expect(yield* readMcpServers("user-2")).toEqual([]);
    expect(yield* readMcpSecret("user-2", id)).toBeUndefined();
  }).pipe(Effect.provide(fakeWorkOSLayer)));

  it.effect("gives servers with the same name different tool prefixes that survive a removal", () => Effect.gen(function* () {
    const first = yield* addMcpServer("user-1", linear);
    yield* addMcpServer("user-1", linear);
    yield* addMcpServer("user-1", { ...linear, name: "Проект __ A" });
    yield* addMcpServer("user-1", { ...linear, name: "日本" });
    expect((yield* readMcpServers("user-1")).map(({ slug }) => slug)).toEqual(["linear", "linear-2", "a", "server"]);
    yield* removeMcpServer("user-1", first);
    expect((yield* readMcpServers("user-1")).map(({ slug }) => slug)).toEqual(["linear-2", "a", "server"]);
  }).pipe(Effect.provide(fakeWorkOSLayer)));

  it.effect("refuses private addresses, unsafe headers and too many servers", () => Effect.gen(function* () {
    const refused = (value: unknown) => Effect.flip(addMcpServer("user-1", input(value)));
    const header = (name: string, value = "secret") => ({ ...linear, auth: { kind: "header", name, value } });
    for (const server of [
      { ...linear, url: "http://mcp.linear.app/mcp" }, { ...linear, url: "https://10.0.0.1/mcp" },
      { ...linear, auth: { kind: "token", token: "two words" } },
      header("Host"), header("Mcp-Session-Id"), header("Cookie"), header("Bad Name"), header("X-Key", "a\r\nHost: b"),
    ]) expect(yield* refused(server)).toMatchObject({ status: 400, code: "INVALID_MCP_SERVER" });
    expect(vaultObjectsByName.size).toBe(0);
    yield* Effect.forEach(Array.from({ length: MAX_MCP_SERVERS }), () => addMcpServer("user-1", { ...linear, auth: { kind: "none" } }));
    expect(yield* refused(linear)).toMatchObject({ code: "INVALID_MCP_SERVER" });
  }).pipe(Effect.provide(fakeWorkOSLayer)));

  it.effect("changes projects, the switch and the credential separately", () => Effect.gen(function* () {
    const id = yield* addMcpServer("user-1", linear);
    yield* updateMcpServer("user-1", id, { projectIds: ["project-1"] });
    yield* updateMcpServer("user-1", id, { enabled: false });
    expect(yield* readMcpServers("user-1")).toMatchObject([{ enabled: false, projectIds: ["project-1"] }]);
    yield* updateMcpServer("user-1", id, { projectIds: null, auth: { kind: "header", name: "X-Api-Key", value: "key-2" } });
    const [server] = yield* readMcpServers("user-1");
    expect(server).toMatchObject({ auth: "header", headerName: "X-Api-Key", enabled: false });
    expect(server).not.toHaveProperty("projectIds");
    expect(yield* readMcpSecret("user-1", id)).toEqual({ header: { name: "X-Api-Key", value: "key-2" } });
  }).pipe(Effect.provide(fakeWorkOSLayer)));

  it.effect("leaves nothing behind when a server is removed, even by a save that was already running", () => Effect.gen(function* () {
    const id = yield* addMcpServer("user-1", linear);
    yield* removeMcpServer("user-1", id);
    expect(yield* readMcpSecret("user-1", id)).toBeUndefined();
    expect(yield* Effect.flip(saveMcpSecret("user-1", id, (secret) => secret))).toMatchObject({ code: "MCP_SERVER_NOT_FOUND" });

    const late = yield* addMcpServer("user-1", { ...linear, auth: { kind: "oauth" } });
    fakeVault.createObject.mockImplementationOnce(async ({ name, value }) => {
      const object = { id: "vault-late", name, value, metadata: { versionId: "1" } };
      vaultObjectsByName.set(name, object);
      await Effect.runPromise(removeMcpServer("user-1", late).pipe(Effect.provide(fakeWorkOSLayer)));
      vaultObjectsByName.set(name, object);
      return object;
    });
    expect(yield* Effect.flip(saveMcpSecret("user-1", late, () => ({ header: { name: "a", value: "b" } })))).toMatchObject({ code: "MCP_SERVER_NOT_FOUND" });
    expect(yield* readMcpSecret("user-1", late)).toBeUndefined();
  }).pipe(Effect.provide(fakeWorkOSLayer)));

  it.effect("forgets every server and secret of a deleted account and no one else's", () => Effect.gen(function* () {
    yield* addMcpServer("user-1", linear);
    yield* addMcpServer("user-1", linear);
    yield* addMcpServer("user-2", linear);
    yield* forgetMcpServers("user-1");
    expect(vaultObjectsByName.size).toBe(2);
    expect(yield* readMcpServers("user-2")).toHaveLength(1);
  }).pipe(Effect.provide(fakeWorkOSLayer)));
});
