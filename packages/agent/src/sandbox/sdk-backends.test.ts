import { describe, expect, it } from "@effect/vitest";
import type { ApiKeyBackend } from "@kael/shared/sandbox-backends";
import { Effect, Option } from "effect";
import { afterEach, vi } from "vite-plus/test";

import { withSandboxApiKeys } from "./api-keys";
import { DAYTONA_SNAPSHOT, daytonaBackend } from "./daytona";
import { E2B_ACTIVE_SECONDS, E2B_TEMPLATE, e2bBackend } from "./e2b";
import { FREESTYLE_IDLE_MINUTES, freestyleBackend } from "./freestyle";

type Route = (request: Request, url: URL) => Response | Promise<Response>;

interface Call {
  readonly route: string;
  readonly headers: Headers;
  readonly body: unknown;
}

function fakeApi(host: string, routes: Record<string, Route>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const route = `${request.method} ${url.host === host ? "" : url.host}${url.pathname}`;
    const text = await request.clone().text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    calls.push({ route, headers: request.headers, body });
    return routes[route]?.(request, url) ?? Response.json({ code: "NOT_FOUND", message: "not found" }, { status: 404 });
  });
  return calls;
}

const keyFor = (owned: ApiKeyBackend, key: string) =>
  withSandboxApiKeys((backend) => Effect.succeed(backend === owned ? Option.some(key) : Option.none()));

const routes = (calls: ReadonlyArray<Call>) => calls.map(({ route }) => route);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("E2B", () => {
  const key = keyFor("e2b", "e2b_test");

  it.effect("starts from Kael's template, falls back to E2B's own when it isn't built yet, and pauses instead of deleting", () => Effect.gen(function* () {
    const templates: unknown[] = [];
    const calls = fakeApi("api.e2b.app", {
      "POST /v2/sandboxes": async (request) => {
        const body = await request.json() as Record<string, unknown>;
        templates.push(body.templateID);
        return body.templateID === E2B_TEMPLATE
          ? Response.json({ code: 404, message: "template 'kael' not found" }, { status: 404 })
          : Response.json({ code: 402, message: "no credit" }, { status: 402 });
      },
    });
    const error = yield* e2bBackend().create({ backend: "e2b", labels: { "multibox-project-id": "p1" } }).pipe(Effect.flip);
    expect(templates).toEqual([E2B_TEMPLATE, "base"]);
    expect(error.message).toBe("Your E2B credit has run out. Add a payment method in E2B, then try again.");
    expect(calls[0]?.headers.get("x-api-key")).toBe("e2b_test");
    expect(calls[0]?.body).toMatchObject({
      autoPause: true,
      timeout: E2B_ACTIVE_SECONDS,
      metadata: { "multibox-project-id": "p1" },
      network: { allowPublicTraffic: false },
    });
  }).pipe(key));

  it.effect("does not hide other failures behind the fallback template", () => Effect.gen(function* () {
    const calls = fakeApi("api.e2b.app", {
      "POST /v2/sandboxes": () => Response.json({ code: 401, message: "bad key" }, { status: 401 }),
    });
    const error = yield* e2bBackend().create({ backend: "e2b" }).pipe(Effect.flip);
    expect(error.message).toBe("E2B rejected your API key. Update it in Settings.");
    expect(calls).toHaveLength(1);
  }).pipe(key));

  it.effect("reads a paused machine's status without waking it", () => Effect.gen(function* () {
    const calls = fakeApi("api.e2b.app", {
      "GET /sandboxes/s1": () => Response.json({ sandboxID: "s1", state: "paused" }),
    });
    const e2b = e2bBackend();
    expect(yield* e2b.status("e2b:s1")).toEqual({ status: "stopped", rawState: "paused" });
    expect(yield* e2b.status("e2b:gone")).toEqual({ status: "unknown", rawState: "deleted" });
    expect((yield* e2b.inspect("e2b:s1").pipe(Effect.flip)).reason._tag).toBe("SandboxRuntimeNotStartedError");
    expect(calls.every(({ route }) => route.startsWith("GET "))).toBe(true);
  }).pipe(key));

  it.effect("opens a port with the machine's private token", () => Effect.gen(function* () {
    fakeApi("api.e2b.app", {
      "GET /sandboxes/s1": () => Response.json({
        sandboxID: "s1",
        templateID: "kael",
        state: "running",
        metadata: { "sandbox-sdk": "1" },
        startedAt: "2026-12-22T00:00:00Z",
        endAt: "2026-12-22T00:05:00Z",
      }),
      "POST /v2/sandboxes/s1/connect": () => Response.json({ sandboxID: "s1", envdVersion: "0.5.0", envdAccessToken: "envd", trafficAccessToken: "traffic" }),
    });
    const access = yield* e2bBackend().portAccess!("e2b:s1", 7681);
    expect(access).toEqual({ url: "https://7681-s1.e2b.app", headers: { "e2b-traffic-access-token": "traffic" } });
  }).pipe(key));
});

describe("Daytona", () => {
  const key = keyFor("daytona", "dtn_test");

  it.live("starts a stopped machine once and waits until it runs", () => Effect.gen(function* () {
    const states = ["stopped", "starting", "started"];
    const calls = fakeApi("app.daytona.io", {
      "GET /api/sandbox/s1": () => Response.json({
        id: "s1",
        state: states.length > 1 ? states.shift() : states[0],
        createdAt: "2026-12-22T00:00:00Z",
        labels: { "multibox-project-id": "p1", other: "app" },
        toolboxProxyUrl: "https://proxy.daytona.work/toolbox",
      }),
      "POST /api/sandbox/s1/start": () => Response.json({ id: "s1", state: "starting" }),
    });
    const machine = yield* daytonaBackend().start("daytona:s1");
    expect(machine.id).toBe("daytona:s1");
    expect(machine.labels).toEqual({ "multibox-project-id": "p1" });
    expect(routes(calls).filter((route) => route.endsWith("/start"))).toEqual(["POST /api/sandbox/s1/start"]);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer dtn_test");
  }).pipe(key));

  it.effect("treats a destroyed machine as deleted and reports a stopped one without starting it", () => Effect.gen(function* () {
    const calls = fakeApi("app.daytona.io", {
      "GET /api/sandbox/gone": () => Response.json({ id: "gone", state: "destroyed" }),
      "GET /api/sandbox/s1": () => Response.json({ id: "s1", state: "archived" }),
    });
    const daytona = daytonaBackend();
    expect(yield* daytona.status("daytona:gone")).toEqual({ status: "unknown", rawState: "deleted" });
    expect(yield* daytona.status("daytona:s1")).toEqual({ status: "stopped", rawState: "archived" });
    expect(calls.every(({ route }) => route.startsWith("GET "))).toBe(true);
  }).pipe(key));

  it.effect("creates from the medium snapshot with a five minute idle stop", () => Effect.gen(function* () {
    const calls = fakeApi("app.daytona.io", {
      "POST /api/sandbox": () => Response.json({ message: "no credit" }, { status: 402 }),
    });
    const error = yield* daytonaBackend().create({ backend: "daytona", labels: { "multibox-project-id": "p1" } }).pipe(Effect.flip);
    expect(error.message).toBe("Your Daytona credit has run out. Add credit in Daytona, then try again.");
    expect(calls[0]?.body).toMatchObject({ snapshot: DAYTONA_SNAPSHOT, autoStopInterval: 5, labels: { "multibox-project-id": "p1" } });
  }).pipe(key));

  it.effect("signs a short-lived link for a port and deletes a snapshot by its name", () => Effect.gen(function* () {
    const calls = fakeApi("app.daytona.io", {
      "GET /api/sandbox/s1/ports/7681/signed-preview-url": () => Response.json({ sandboxId: "s1", port: 7681, token: "t", url: "https://7681-t.proxy.daytona.work" }),
      "GET /api/snapshots/setup": () => Response.json({ id: "snap_1", name: "setup" }),
      "DELETE /api/snapshots/snap_1": () => new Response(null, { status: 200 }),
    });
    const daytona = daytonaBackend();
    expect(yield* daytona.portAccess!("daytona:s1", 7681)).toEqual({ url: "https://7681-t.proxy.daytona.work", headers: {} });
    yield* daytona.deleteSnapshot!("daytona:setup");
    yield* daytona.deleteSnapshot!("daytona:already-gone");
    expect(routes(calls)).toContain("DELETE /api/snapshots/snap_1");
  }).pipe(key));
});

describe("Freestyle", () => {
  const key = keyFor("freestyle", "fs_test");
  const vm = { id: "vm1", vpcs: [], metadata: { "sandbox-sdk": "1" }, createdAt: "2026-12-22T00:00:00Z" };

  it.live("creates a VM that pauses when idle, and deletes it when /home/user can't be prepared", () => Effect.gen(function* () {
    const calls = fakeApi("api.freestyle.sh", {
      "POST /v5/vms": async (request) => Response.json({
        ...vm,
        ...await request.json() as object,
        state: "running",
        firewallRules: [{ action: "allow", source: { vmId: "vm1" }, destination: { public: true } }],
      }),
      "GET /v5/vms/vm1": () => Response.json({ ...vm, state: "running" }),
      "POST /v5/vms/vm1/exec-await": () => Response.json({ stdout: "", stderr: "denied", statusCode: 1 }),
      "DELETE /v5/vms/vm1": () => Response.json({}),
    });
    yield* freestyleBackend().create({ backend: "freestyle", labels: { "multibox-project-id": "p1" } }).pipe(Effect.flip);
    expect(calls[0]?.body).toMatchObject({ idleTimeoutSeconds: FREESTYLE_IDLE_MINUTES * 60 });
    expect(routes(calls).at(-1)).toBe("DELETE /v5/vms/vm1");
  }).pipe(key));

  it.live("resumes a paused VM once", () => Effect.gen(function* () {
    const states = ["paused", "starting", "running"];
    const calls = fakeApi("api.freestyle.sh", {
      "GET /v5/vms/vm1/fs/read": () => Response.json({ key: null, labels: { "multibox-project-id": "p1" } }),
      "GET /v5/vms/vm1": () => Response.json({ ...vm, state: states.length > 1 ? states.shift() : states[0] }),
      "POST /v5/vms/vm1/start": () => Response.json({ id: "vm1", state: "starting" }),
    });
    expect((yield* freestyleBackend().start("freestyle:vm1")).id).toBe("freestyle:vm1");
    expect(routes(calls).filter((route) => route === "POST /v5/vms/vm1/start")).toHaveLength(1);
  }).pipe(key));
});

describe("what each backend offers", () => {
  it("matches the features shown in Settings", () => {
    const offers = [e2bBackend(), daytonaBackend(), freestyleBackend()].map((backend) => ({
      label: backend.label,
      snapshots: backend.snapshot !== undefined && backend.deleteSnapshot !== undefined,
      terminal: backend.relays?.includes("terminal") === true && backend.portAccess !== undefined,
      forks: backend.fork !== undefined,
    }));
    expect(offers).toEqual([
      { label: "E2B", snapshots: true, terminal: true, forks: false },
      { label: "Daytona", snapshots: true, terminal: true, forks: false },
      { label: "Freestyle", snapshots: true, terminal: false, forks: false },
    ]);
  });
});
