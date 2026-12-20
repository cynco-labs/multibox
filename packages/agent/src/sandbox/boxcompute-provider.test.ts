import { describe, expect, it } from "@effect/vitest";
import type { OutputChunk } from "@opencoredev/sandbox-sdk/provider";
import { Effect, Option } from "effect";

import { withSandboxApiKeys } from "./api-keys";
import { BoxComputeApi, boxComputeBackend } from "./boxcompute";
import { makeBoxComputeClient } from "./boxcompute-api";
import { boxComputeProvider, workspacePath } from "./boxcompute-provider";

type Route = (request: Request, url: URL) => Response | Promise<Response>;

const API = "/api/v2";
const base64 = (text: string | Uint8Array) => btoa(String.fromCharCode(...(typeof text === "string" ? new TextEncoder().encode(text) : text)));
const failure = (status: number, code: string, error = code) => Response.json({ code, error }, { status });

function fakeBoxCompute(routes: Record<string, Route>) {
  const requests: Request[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    const url = new URL(request.url);
    const route = routes[`${request.method} ${url.pathname.slice(API.length)}`];
    return route ? route(request, url) : failure(404, "NOT_FOUND", "Sandbox not found");
  };
  return { fetch, requests, client: makeBoxComputeClient({ apiKey: "bc_live_test", fetch }) };
}

const sandbox = (state: string, extra: Record<string, unknown> = {}) =>
  Response.json({ sandbox: { id: "sbx_1", workspaceId: "ws_1", name: "multibox", state, vmSandbox: true, createdAt: 1, lastUsedAt: null, ...extra } });

type Page = string | Uint8Array;
const bytes = (page: Page) => typeof page === "string" ? new TextEncoder().encode(page) : page;

function operationRoutes(output: { stdout: Page[]; stderr?: Page[] }, final: Record<string, unknown>) {
  const pages = { stdout: output.stdout.map(bytes), stderr: (output.stderr ?? []).map(bytes) };
  const offsets = { stdout: [0], stderr: [0] };
  for (const name of ["stdout", "stderr"] as const) for (const page of pages[name]) offsets[name].push(offsets[name].at(-1)! + page.length);
  let waits = 0;
  return {
    "POST /sandboxes/sbx_1/operations": () => Response.json({ operation: { operationId: "op_1", state: "running", exitCode: null } }, { status: 202 }),
    "POST /sandboxes/sbx_1/operations/op_1/wait": () => {
      waits += 1;
      return Response.json({ operation: waits >= 1 ? { operationId: "op_1", ...final } : { operationId: "op_1", state: "running" } });
    },
    "GET /sandboxes/sbx_1/operations/op_1/output": (_request: Request, url: URL) => {
      const name = url.searchParams.get("stream") === "stderr" ? "stderr" : "stdout";
      const offset = Number(url.searchParams.get("offset"));
      const index = offsets[name].indexOf(offset);
      const page = index >= 0 ? pages[name][index] : undefined;
      return Response.json({ stream: name, dataBase64: page ? base64(page) : "", offset, nextOffset: offset + (page?.length ?? 0), earliestOffset: 0, truncated: false });
    },
  } satisfies Record<string, Route>;
}

const exec = (command: string, chunks: OutputChunk[] = [], extra: { timeoutMs?: number; stdin?: string } = {}) => ({
  command,
  cwd: "/home/user/repo",
  env: { CI: "1" },
  timeoutMs: extra.timeoutMs ?? 30_000,
  ...(extra.stdin !== undefined && { stdin: extra.stdin }),
  onChunk: (chunk: OutputChunk) => chunks.push(chunk),
});

describe("BoxCompute paths", () => {
  it("keeps Multibox's home on the workspace disk BoxCompute's file API can reach", () => {
    expect(workspacePath("/home/user")).toBe("/workspace/home");
    expect(workspacePath("/home/user/repo/a.ts")).toBe("/workspace/home/repo/a.ts");
    expect(workspacePath("/workspace/x/")).toBe("/workspace/x");
    expect(workspacePath("/home/username")).toBeUndefined();
    expect(workspacePath("/tmp/x")).toBeUndefined();
    expect(workspacePath("/home/user/../etc/passwd")).toBeUndefined();
  });
});

describe("BoxCompute provider", () => {
  it("runs a command through bash in the workspace, streams both outputs whole and reports the exit code", async () => {
    const accent = new TextEncoder().encode("café\n");
    const { client, requests } = fakeBoxCompute(operationRoutes(
      { stdout: [accent.slice(0, 4), accent.slice(4)], stderr: ["warn\n"] },
      { state: "failed", exitCode: 3 },
    ));
    const chunks: OutputChunk[] = [];
    const result = await boxComputeProvider(client).exec("bc:sbx_1", exec("make", chunks));
    expect(result).toEqual({ exitCode: 3, timedOut: false });
    const text = (stream: string) => chunks.filter((chunk) => chunk.stream === stream).map((chunk) => chunk.text).join("");
    expect(text("stdout")).toBe("café\n");
    expect(text("stderr")).toBe("warn\n");
    const start = requests.find((request) => request.method === "POST" && request.url.endsWith("/operations"));
    expect(start?.headers.get("authorization")).toBe("Bearer bc_live_test");
    expect(start?.headers.get("idempotency-key")).toMatch(/^multibox-/);
    const body = await start?.json() as { argv: string[]; cwd: string; timeoutSeconds: number };
    expect(body.cwd).toBe("/workspace");
    expect(body.timeoutSeconds).toBe(30);
    expect(body.argv.slice(0, 2)).toEqual(["bash", "-c"]);
    expect(body.argv[2]).toBe("export HOME='/home/user'\nexport CI='1'\ncd '/home/user/repo' || exit 1\nmake");
  });

  it("caps a command at BoxCompute's 15 minutes and reports its timeout as a timeout", async () => {
    const { client, requests } = fakeBoxCompute(operationRoutes({ stdout: [] }, { state: "timedOut", exitCode: null }));
    const result = await boxComputeProvider(client).exec("bc:sbx_1", exec("sleep 2000", [], { timeoutMs: 3_600_000 }));
    expect(result).toEqual({ exitCode: null, timedOut: true });
    const start = requests.find((request) => request.url.endsWith("/operations"));
    expect(start).toBeDefined();
    expect(await start?.json()).toMatchObject({ timeoutSeconds: 900 });
  });

  it("stages stdin and long scripts as files, since argv is short and has no stdin", async () => {
    const writes: string[] = [];
    const { client, requests } = fakeBoxCompute({
      ...operationRoutes({ stdout: ["ok\n"] }, { state: "completed", exitCode: 0 }),
      "PUT /sandboxes/sbx_1/files/content": (_request, url) => {
        writes.push(url.searchParams.get("path") ?? "");
        return new Response(null, { status: 204 });
      },
    });
    await boxComputeProvider(client).exec("bc:sbx_1", exec(`echo ${"x".repeat(9_000)}`, [], { stdin: "input" }));
    expect(writes).toHaveLength(2);
    for (const path of writes) expect(path).toMatch(/^\/workspace\/\.multibox\/[0-9a-f-]{36}$/);
    const body = await requests.find((request) => request.url.endsWith("/operations"))?.json() as { argv: string[] };
    expect(body.argv.slice(0, 2)).toEqual(["bash", "-c"]);
    expect(body.argv[2]).toContain(`rm -f '${writes[0]}' '${writes[1]}'`);
    expect(body.argv.slice(3)).toEqual(["multibox", writes[1]]);
  });

  it("creates in the Multibox workspace, falls back to the small size a free account allows, and prepares the home", async () => {
    const sizes: string[] = [];
    const { client, requests } = fakeBoxCompute({
      "GET /me": () => Response.json({ account: { id: "a", email: null, name: null }, apiKey: { id: "k", name: "k", scopes: ["sandbox:create"], createdAt: 0, lastUsedAt: null, workspaceId: null } }),
      "GET /workspaces": () => Response.json({ workspaces: [{ id: "ws_other", name: "Personal", createdAt: 0 }] }),
      "POST /workspaces": () => Response.json({ workspace: { id: "ws_mb", name: "Multibox", createdAt: 0 } }, { status: 201 }),
      "POST /sandboxes": async (request) => {
        const body = await request.json() as { size: string; workspaceId: string; metadata: Record<string, string> };
        sizes.push(body.size);
        if (body.size === "large") return failure(403, "FEATURE_ACCESS_DENIED", "Large VMs need a paid plan");
        expect(body.workspaceId).toBe("ws_mb");
        expect(body.metadata).toEqual({ "multibox-project-id": "p1" });
        return sandbox("pending", { metadata: body.metadata });
      },
      "GET /sandboxes/sbx_1": () => sandbox("running", { metadata: { "multibox-project-id": "p1" } }),
      ...operationRoutes({ stdout: [] }, { state: "completed", exitCode: 0 }),
    });
    const info = await boxComputeProvider(client).create({ labels: { "multibox-project-id": "p1" } });
    expect(info).toMatchObject({ id: "bc:sbx_1", labels: { "multibox-project-id": "p1" }, state: "running" });
    expect(sizes).toEqual(["large", "small"]);
    const setup = await requests.find((request) => request.url.endsWith("/operations"))?.json() as { argv: string[] };
    expect(setup.argv[2]).toContain("ln -s /workspace/home /home/user");
  });

  it("deletes a new sandbox it could not prepare", async () => {
    let deleted = false;
    const { client } = fakeBoxCompute({
      "GET /me": () => Response.json({ account: { id: "a", email: null, name: null }, apiKey: { id: "k", name: "k", scopes: [], createdAt: 0, lastUsedAt: null, workspaceId: "ws_1" } }),
      "POST /sandboxes": () => sandbox("running"),
      ...operationRoutes({ stdout: [], stderr: ["apt failed\n"] }, { state: "completed", exitCode: 100 }),
      "DELETE /sandboxes/sbx_1": () => {
        deleted = true;
        return new Response(null, { status: 204 });
      },
    });
    await expect(boxComputeProvider(client).create({ labels: {} })).rejects.toMatchObject({ message: expect.stringContaining("apt failed") });
    expect(deleted).toBe(true);
  });
});

describe("BoxCompute backend", () => {
  const key = withSandboxApiKeys((backend) => Effect.succeed(backend === "boxcompute" ? Option.some("bc_live_test") : Option.none()));
  const backend = (fetch: typeof globalThis.fetch) => boxComputeBackend(BoxComputeApi.make(fetch));

  it.effect("reports a stopped machine as stopped and an expired or missing one as deleted, without starting it", () => Effect.gen(function* () {
    const { fetch, requests } = fakeBoxCompute({
      "GET /sandboxes/sbx_1": () => sandbox("cold"),
      "GET /sandboxes/sbx_2": () => sandbox("expired", { id: "sbx_2" }),
    });
    const box = backend(fetch);
    expect(yield* box.status("bc:sbx_1")).toEqual({ status: "stopped", rawState: "cold" });
    expect(yield* box.status("bc:sbx_2")).toEqual({ status: "unknown", rawState: "deleted" });
    expect(yield* box.status("bc:sbx_3")).toEqual({ status: "unknown", rawState: "deleted" });
    const read = yield* box.readFile("bc:sbx_1", "/home/user/repo/a.ts").pipe(Effect.flip);
    expect(read.reason._tag).toBe("SandboxRuntimeNotStartedError");
    expect(requests.every((request) => request.method === "GET" && !request.url.includes("/files"))).toBe(true);
  }).pipe(key));

  it.effect("reads a file from the workspace disk and refuses one over 5 MB", () => Effect.gen(function* () {
    const { fetch, requests } = fakeBoxCompute({
      "GET /sandboxes/sbx_1": () => sandbox("running"),
      "GET /sandboxes/sbx_1/files/content": (_request, url) => {
        const size = url.searchParams.get("path")?.endsWith("big.bin") ? 6 * 1024 * 1024 : 3;
        const max = Number(url.searchParams.get("maxBytes"));
        const length = Math.min(size, max);
        return new Response(new Uint8Array(length).fill(97), { headers: { "x-boxcompute-eof": String(length >= size), "x-boxcompute-next-offset": String(length) } });
      },
    });
    const box = backend(fetch);
    expect(new TextDecoder().decode(yield* box.readFile("bc:sbx_1", "/home/user/a.txt"))).toBe("aaa");
    expect(new URL(requests.at(-1)!.url).searchParams.get("path")).toBe("/workspace/home/a.txt");
    const big = yield* box.readFile("bc:sbx_1", "/home/user/big.bin").pipe(Effect.flip);
    expect(big.reason._tag).toBe("SandboxFileTooLarge");
  }).pipe(key));

  it.effect("tells the user their credit ran out when BoxCompute accepts a machine and then refuses to provision it", () => Effect.gen(function* () {
    let creates = 0;
    const keys: (string | null)[] = [];
    const { fetch } = fakeBoxCompute({
      "GET /me": () => Response.json({ account: { id: "a", email: null, name: null }, apiKey: { id: "k", name: "k", scopes: [], createdAt: 0, lastUsedAt: null, workspaceId: "ws_1" } }),
      "POST /sandboxes": (request) => {
        creates += 1;
        keys.push(request.headers.get("idempotency-key"));
        return creates === 1
          ? sandbox("pending")
          : failure(402, "INSUFFICIENT_CREDIT", "Your BoxCompute credit is exhausted. Add credit to continue using AI and compute.");
      },
      "GET /sandboxes/sbx_1": () => sandbox("expired"),
      "DELETE /sandboxes/sbx_1": () => new Response(null, { status: 204 }),
    });
    const error = yield* backend(fetch).create({ backend: "boxcompute", labels: {} }).pipe(Effect.flip);
    expect(error.reason).toMatchObject({ _tag: "SandboxRefused", message: "Your BoxCompute credit has run out. Add credit in BoxCompute, then try again." });
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  }).pipe(key));

  it("offers no fork, snapshot, desktop, browser, terminal or ports", () => {
    const box = backend(fakeBoxCompute({}).fetch);
    expect([box.fork, box.snapshot, box.deleteSnapshot, box.streamUrl, box.hostPort]).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});
