import { promises as dns } from "node:dns";

import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect, vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));

import { McpHttp } from "#/lib/mcp-http-server";

import { WorkerMcpHttpLayer } from "./mcp-http";

it.live("the worker checks the address it connects to, so a host name cannot lead inside", () => Effect.gen(function* () {
  const { fetch } = yield* McpHttp;
  vi.spyOn(dns.Resolver.prototype, "resolve6").mockResolvedValue([]);
  const resolve4 = vi.spyOn(dns.Resolver.prototype, "resolve4");
  for (const address of ["127.0.0.1", "169.254.169.254", "10.0.0.8"]) {
    resolve4.mockResolvedValue([address]);
    const error = yield* Effect.flip(Effect.tryPromise({ try: () => fetch("https://rebind.example.com/"), catch: (cause) => cause }));
    expect(error).toMatchObject({ _tag: "McpError", reason: "blocked" });
  }
  expect(resolve4).toHaveBeenCalledTimes(3);
}).pipe(Effect.provide(WorkerMcpHttpLayer)));
