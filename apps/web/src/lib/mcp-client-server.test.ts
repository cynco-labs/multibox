import { vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));

import { it } from "@effect/vitest";
import type { ToolSet } from "ai";
import { Effect, Fiber, Layer, Logger, Schema } from "effect";
import { TestClock } from "effect/testing";
import { beforeEach, describe, expect } from "vite-plus/test";

import { turnMcpTools } from "./mcp-client-server";
import { McpHttp } from "./mcp-http-server";
import { fakeMcpServer, fakeNetwork } from "./mcp-network.fake";
import { AddMcpServer, addMcpServer, updateMcpServer } from "./mcp-store-server";
import { fakeVault, fakeWorkOSLayer, resetFakeVault } from "./workos-vault-store.fake";

beforeEach(resetFakeVault);

const TOKEN = "tok_super_secret_1";

const add = (name: string, auth: unknown = { kind: "none" }) =>
  addMcpServer("user-1", Schema.decodeUnknownSync(AddMcpServer)({ name, url: `https://${name.toLowerCase()}.example.com/mcp`, auth }));

function services(network: ReturnType<typeof fakeNetwork>) {
  const logs: string[] = [];
  const logger = Logger.layer([Logger.map(Logger.formatStructured, (entry) => void logs.push(JSON.stringify(entry)))]);
  return { logs, layer: Layer.mergeAll(McpHttp.layerFrom(network.send), fakeWorkOSLayer, logger) };
}

const call = (tools: ToolSet, name: string, input: unknown = {}) =>
  Promise.resolve(tools[name]?.execute?.(input, { toolCallId: "call-1", messages: [], context: {} }));

describe("the MCP tools of a turn", () => {
  it.live("come from the servers that are on for the project, with the credential sent only to its server", () => {
    const network = fakeNetwork({
      "linear.example.com": fakeMcpServer({
        tools: [{ name: "create_issue" }],
        accepts: (authorization) => authorization === `Bearer ${TOKEN}`,
        call: (name, input) => ({ content: [{ type: "text", text: `${name} ${JSON.stringify(input)} with ${TOKEN}` }] }),
      }),
      "docs.example.com": fakeMcpServer({ tools: [{ name: "search" }] }),
    });
    return Effect.gen(function* () {
      yield* add("Linear", { kind: "token", token: TOKEN });
      yield* add("Docs");
      yield* updateMcpServer("user-1", yield* add("Off"), { enabled: false });
      yield* updateMcpServer("user-1", yield* add("Elsewhere"), { projectIds: ["project-2"] });
      const { tools, note } = yield* turnMcpTools("user-1", "project-1");
      expect(Object.keys(tools)).toEqual(["mcp__docs__search", "mcp__linear__create_issue"]);
      expect(note).toBeUndefined();
      expect(yield* Effect.promise(() => call(tools, "mcp__linear__create_issue", { title: "Bug" }))).toBe('create_issue {"title":"Bug"} with [redacted]');
      for (const { url, headers } of network.requests) {
        expect(headers.get("authorization")).toBe(url.startsWith("https://linear.") ? `Bearer ${TOKEN}` : null);
      }
    }).pipe(Effect.scoped, Effect.provide(services(network).layer));
  });

  it.live("leave out servers that are down, refuse access or redirect, and tell the turn which", () => {
    const network = fakeNetwork({
      "good.example.com": fakeMcpServer({ tools: [{ name: "search" }] }),
      "locked.example.com": fakeMcpServer({ tools: [], accepts: () => false }),
      "broken.example.com": () => new Response(`stack trace with ${TOKEN}`, { status: 500 }),
      "moved.example.com": () => new Response(null, { status: 307, headers: { location: "https://169.254.169.254/" } }),
    });
    const { layer, logs } = services(network);
    return Effect.gen(function* () {
      for (const name of ["Good", "Down", "Broken", "Moved"]) yield* add(name);
      yield* add("Locked", { kind: "token", token: TOKEN });
      yield* add("Unsigned", { kind: "oauth" });
      const { tools, note } = yield* turnMcpTools("user-1", "project-1");
      expect(Object.keys(tools)).toEqual(["mcp__good__search"]);
      expect(note?.split("\n").slice(1)).toEqual([
        "- Down: Kael could not reach it.",
        "- Broken: it answered with HTTP 500.",
        "- Moved: it redirects elsewhere; use the address it redirects to.",
        "- Locked: it refused access; reconnect it in Settings → MCP servers.",
        "- Unsigned: it refused access; reconnect it in Settings → MCP servers.",
      ]);
      expect(network.requests.some(({ url }) => url.includes("169.254"))).toBe(false);
      expect(logs).toHaveLength(5);
      expect(logs.join()).not.toContain(TOKEN);
      expect(logs.join()).not.toContain("example.com");
    }).pipe(Effect.scoped, Effect.provide(layer));
  });

  it.effect("do not wait for a server that never answers", () => {
    const network = fakeNetwork({
      "slow.example.com": () => new Promise<Response>(() => undefined),
      "good.example.com": fakeMcpServer({ tools: [{ name: "search" }] }),
    });
    return Effect.gen(function* () {
      yield* add("Slow");
      yield* add("Good");
      const turn = yield* Effect.forkChild(turnMcpTools("user-1", "project-1"));
      yield* Effect.promise(() => vi.waitFor(() => expect(network.requests.some(({ body }) => body.includes("tools/list"))).toBe(true)));
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)));
      yield* TestClock.adjust("8 seconds");
      const { tools, note } = yield* Fiber.join(turn);
      expect(Object.keys(tools)).toEqual(["mcp__good__search"]);
      expect(note).toContain("- Slow: it did not answer in time.");
    }).pipe(Effect.scoped, Effect.provide(services(network).layer));
  });

  it.live("are empty, with a note, when the list itself cannot be read", () => {
    const { layer } = services(fakeNetwork({}));
    return Effect.gen(function* () {
      fakeVault.readObjectByName.mockRejectedValueOnce(Object.assign(new Error("Vault is down"), { status: 503 }));
      expect(yield* turnMcpTools("user-1", "project-1")).toMatchObject({ tools: {}, note: expect.stringContaining("could not read") });
    }).pipe(Effect.scoped, Effect.provide(layer));
  });

  it.live("report a failed call to the model without the server's raw response", () => {
    let healthy = true;
    const good = fakeMcpServer({ tools: [{ name: "search" }] });
    const network = fakeNetwork({ "docs.example.com": (request) => healthy ? good(request) : new Response(`<html>${TOKEN}</html>`, { status: 502 }) });
    return Effect.gen(function* () {
      yield* add("Docs");
      const { tools } = yield* turnMcpTools("user-1", "project-1");
      healthy = false;
      const error = yield* Effect.flip(Effect.tryPromise({ try: () => call(tools, "mcp__docs__search"), catch: (cause) => cause }));
      expect(error).toMatchObject({ message: "The call to Docs failed: it answered with HTTP 502. It may still have taken effect." });
    }).pipe(Effect.scoped, Effect.provide(services(network).layer));
  });
});
