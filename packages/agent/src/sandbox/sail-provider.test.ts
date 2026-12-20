import { describe, expect, it } from "@effect/vitest";
import { SandboxError as SdkError } from "@opencoredev/sandbox-sdk";
import type { OutputChunk } from "@opencoredev/sandbox-sdk/provider";
import { Effect, Layer, Option } from "effect";

import { BoatApi } from "./boat";
import { SandboxError, SandboxRefused } from "./errors";

import { makeSailClient } from "./sail-api";
import { sailBoxIdentity, sailBoxName, sailProvider } from "./sail-provider";
import { SailApi, sailBackend } from "./sail";
import { withSandboxApiKeys } from "./api-keys";
import { Sandboxes } from "./sandboxes";
import { BoxComputeApi } from "./boxcompute";
import { BrunyApi } from "./bruny";

const sailKey = (key: string) => withSandboxApiKeys((backend) => Effect.succeed(backend === "sail" ? Option.some(key) : Option.none()));

type Route = (request: Request) => Response | Promise<Response>;

function fakeSail(routes: Record<string, Route>) {
  const requests: Request[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    const url = new URL(request.url);
    const route = routes[`${request.method} ${url.pathname}`];
    if (!route) return new Response(JSON.stringify({ error: { message: "sailbox not found", type: "not_found_error", code: "not_found" } }), { status: 404 });
    return route(request);
  };
  return { fetch, requests };
}

const ndjson = (events: unknown[]) => new Response(events.map((event) => JSON.stringify(event)).join("\n") + "\n");
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

describe("Sail sandbox names", () => {
  it("carries Multibox labels in the name, since Sail has no labels", () => {
    const name = sailBoxName(undefined, { "multibox-project-id": "p1" });
    expect(sailBoxIdentity(name)).toEqual({ name: "multibox", labels: { "multibox-project-id": "p1" } });
    expect(sailBoxIdentity("made in the dashboard")).toEqual({ name: "made in the dashboard", labels: {} });
    expect(() => sailBoxName(undefined, { label: "x".repeat(200) })).toThrow(SdkError);
  });
});

describe("Sail provider", () => {
  it("streams output in order, keeps characters split across events whole, and reports the exit code", async () => {
    const bytes = new TextEncoder().encode("café\n");
    const { fetch, requests } = fakeSail({
      "POST /v1/sailboxes/sb_1/exec": () => ndjson([
        { type: "started", exec_request_id: "ex_1" },
        { type: "stdout", data: base64(bytes.slice(0, 4)) },
        { type: "heartbeat" },
        { type: "stdout", data: base64(bytes.slice(4)) },
        { type: "stderr", data: base64(new TextEncoder().encode("warn\n")) },
        { type: "exit", status: "failed", return_code: 3 },
      ]),
    });
    const chunks: OutputChunk[] = [];
    const result = await sailProvider(makeSailClient({ apiKey: "sk_test", fetch })).exec("sail:sb_1", {
      command: "make", cwd: "/home/user/repo", env: { CI: "1" }, timeoutMs: 1500, onChunk: (chunk) => chunks.push(chunk),
    });
    expect(result).toEqual({ exitCode: 3, timedOut: false });
    expect(chunks.map((chunk) => chunk.text).join("")).toBe("café\nwarn\n");
    const body = await requests[0]?.json();
    expect(body).toEqual({ command: "make", cwd: "/home/user/repo", env: { HOME: "/home/user", CI: "1" }, timeout: 2 });
    expect(requests[0]?.headers.get("user-agent")).toBe("Multibox");
    expect(requests[0]?.headers.get("authorization")).toBe("Bearer sk_test");
  });

  it("reports a timeout as a timeout, not an exit code", async () => {
    const { fetch } = fakeSail({
      "POST /v1/sailboxes/sb_1/exec": () => ndjson([{ type: "started", exec_request_id: "ex_1" }, { type: "exit", status: "timed_out", return_code: 124, timed_out: true }]),
    });
    const result = await sailProvider(makeSailClient({ apiKey: "k", fetch })).exec("sail:sb_1", { command: "sleep 9", cwd: "/", env: {}, timeoutMs: 1000, onChunk: () => undefined });
    expect(result).toEqual({ exitCode: null, timedOut: true });
  });

  it("tells a missing file from a missing sandbox, though Sail gives both the same code", async () => {
    const missing = (message: string) => () => new Response(JSON.stringify({ error: { message, type: "not_found_error", code: "not_found" } }), { status: 404 });
    const { fetch } = fakeSail({
      "GET /v1/sailboxes/sb_1/files": missing("read sailbox file: open /x: no such file or directory"),
      "GET /v1/sailboxes/sb_2/files": missing("sailbox \"sb_2\" not found"),
    });
    const provider = sailProvider(makeSailClient({ apiKey: "k", fetch }));
    await expect(provider.files.read("sail:sb_1", "/x")).rejects.toMatchObject({ code: "file_not_found" });
    await expect(provider.files.read("sail:sb_2", "/x")).rejects.toMatchObject({ code: "not_found" });
  });

  it("stops reading a file once it passes the limit, whether or not Sail sends its length", async () => {
    const chunked = (sizes: number[]) => () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (const size of sizes) controller.enqueue(new Uint8Array(size).fill(97));
        controller.close();
      },
    }));
    const { fetch } = fakeSail({
      "GET /v1/sailboxes/sb_1/files": chunked([4, 4]),
      "GET /v1/sailboxes/sb_2/files": chunked([4, 3]),
      "GET /v1/sailboxes/sb_3/files": () => new Response("tiny", { headers: { "content-length": "9" } }),
    });
    const client = makeSailClient({ apiKey: "k", fetch });
    await expect(client.readFileUpTo("sb_1", "/x", 7)).resolves.toBeUndefined();
    await expect(client.readFileUpTo("sb_2", "/x", 7)).resolves.toEqual(new Uint8Array(7).fill(97));
    await expect(client.readFileUpTo("sb_3", "/x", 7)).resolves.toBeUndefined();
  });

  it("treats an ended Sailbox as gone", async () => {
    const { fetch } = fakeSail({
      "GET /v1/sailboxes/sb_1": () => Response.json({ sailbox_id: "sb_1", status: "terminated" }),
    });
    await expect(sailProvider(makeSailClient({ apiKey: "k", fetch })).connect("sail:sb_1")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("Sail backend", () => {
  const backend = (fetch: typeof globalThis.fetch) => sailBackend(SailApi.make(fetch));

  it.effect("refuses without a key, and turns a rejected key into a request to update it", () => Effect.gen(function* () {
    const { fetch } = fakeSail({
      "GET /v1/sailboxes/sb_1": () => new Response(JSON.stringify({ error: { message: "invalid api key" } }), { status: 401 }),
    });
    const noKey = yield* backend(fetch).status("sail:sb_1").pipe(Effect.flip);
    expect(noKey.reason._tag).toBe("SandboxRefused");
    const rejected = yield* backend(fetch).status("sail:sb_1").pipe(sailKey("bad"), Effect.flip);
    expect(rejected.message).toContain("Update it in Settings");
  }));

  it.effect("reports a sleeping machine as stopped and an ended one as deleted, so idle cleanup works", () => Effect.gen(function* () {
    const { fetch } = fakeSail({
      "GET /v1/sailboxes/sb_1": () => Response.json({ sailbox_id: "sb_1", status: "sleeping" }),
      "GET /v1/sailboxes/sb_2": () => Response.json({ sailbox_id: "sb_2", status: "terminated" }),
    });
    const sail = backend(fetch);
    expect(yield* sail.status("sail:sb_1")).toEqual({ status: "stopped", rawState: "sleeping" });
    expect(yield* sail.status("sail:sb_2")).toEqual({ status: "unknown", rawState: "deleted" });
    expect(yield* sail.status("sail:sb_3")).toEqual({ status: "unknown", rawState: "deleted" });
  }).pipe(sailKey("k")));

  it("offers no desktop, browser, terminal or ports", () => {
    const sail = backend(fakeSail({}).fetch);
    expect(sail.streamUrl).toBeUndefined();
    expect(sail.hostPort).toBeUndefined();
  });
});

describe("choosing where a new machine runs", () => {
  const boatCalls: string[] = [];
  const boat = Layer.succeed(BoatApi, BoatApi.of({
    request: (method, path) => Effect.sync(() => boatCalls.push(`${method} ${path}`)).pipe(
      Effect.andThen(Effect.fail(new SandboxError({ reason: new SandboxRefused({ message: "boat" }) }))),
    ),
    connect: () => Effect.die("unused"),
    destroy: () => Effect.void,
  }));
  const running = { sailbox_id: "sb_new", status: "running", name: sailBoxName(undefined, { "multibox-project-id": "p1" }) };
  const { fetch, requests } = fakeSail({
    "POST /v1/apps/find": () => Response.json({ id: "app_1" }),
    "POST /v1/sailboxes": () => Response.json(running),
    "GET /v1/sailboxes/sb_new": () => Response.json(running),
    "POST /v1/sailboxes/sb_new/exec": () => ndjson([{ type: "started", exec_request_id: "ex" }, { type: "exit", status: "succeeded", return_code: 0 }]),
  });
  const layer = Sandboxes.layerNoDeps.pipe(Layer.provide(Layer.mergeAll(boat, Layer.succeed(SailApi, SailApi.make(fetch)), BoxComputeApi.layer, BrunyApi.layer)));

  it.effect("creates the machine on the backend the thread chose, skipping a snapshot from another backend", () => Effect.gen(function* () {
    const sandboxes = yield* Sandboxes;
    const onSail = yield* sandboxes.create({ backend: "sail", labels: { "multibox-project-id": "p1" } }).pipe(sailKey("k"));
    expect(onSail.id).toBe("sail:sb_new");
    expect(onSail.labels).toEqual({ "multibox-project-id": "p1" });
    const created = requests.find((request) => new URL(request.url).pathname === "/v1/sailboxes" && request.method === "POST");
    expect(yield* Effect.promise(() => created ? created.json() : Promise.resolve(undefined))).toMatchObject({ app_id: "app_1", image: { base: "BASE_IMAGE_DEVBOX" }, vcpu_count: 4, memory_limit_gib: 16 });

    const fromBoatSnapshot = yield* sandboxes.create({ backend: "sail", snapshot: "multibox-p1-setup", labels: {} }).pipe(sailKey("k"));
    expect(fromBoatSnapshot.id).toBe("sail:sb_new");
    expect(boatCalls).toEqual([]);

    yield* sandboxes.create({ backend: "boat", labels: {} }).pipe(Effect.flip);
    expect(boatCalls).toEqual(["POST /sandboxes"]);
    yield* sandboxes.status("boat-7").pipe(Effect.flip);
    expect(boatCalls.at(-1)).toBe("GET /sandboxes/{sandboxId}");
  }).pipe(Effect.provide(layer)));

  it.effect("relays Sail's desktop and terminal, refuses its browser and ports without waking it, and hosts all of them on Boat", () => Effect.gen(function* () {
    const sandboxes = yield* Sandboxes;
    const before = requests.length;
    expect(yield* sandboxes.previewRoute("sail:sb_new", "desktop")).toBe("relayed");
    expect(yield* sandboxes.previewRoute("sail:sb_new", "terminal")).toBe("relayed");
    const browser = yield* sandboxes.previewRoute("sail:sb_new", "browser").pipe(Effect.flip);
    expect(browser.message).toBe("Sail sandboxes don't have a live browser in Multibox yet.");
    const port = yield* sandboxes.hostPort("sail:sb_new", 7681).pipe(Effect.flip);
    expect(port.reason._tag).toBe("SandboxRefused");
    expect(port.message).toBe("Sail sandboxes can't share ports in Multibox yet.");
    expect(requests.length).toBe(before);
    for (const surface of ["desktop", "browser", "terminal"] as const) {
      expect(yield* sandboxes.previewRoute("boat-7", surface)).toBe("hosted");
    }
  }).pipe(Effect.provide(layer)));
});
