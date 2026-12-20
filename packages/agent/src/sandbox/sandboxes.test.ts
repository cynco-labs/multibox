import { assert, describe, expect, it } from "@effect/vitest";
import { Clock, Effect, Fiber, Layer } from "effect";
import { vi } from "vite-plus/test";

import { advance } from "../test/sandboxes";
import { attachableBoat, BoatApi, type BoatMethod, type BoatRequest } from "./boat";
import { SandboxError, SandboxNotFound, SandboxProviderFailure } from "./errors";
import type { SdkSandboxHandle } from "./handle";
import { BoxComputeApi } from "./boxcompute";
import { BrunyApi } from "./bruny";
import { SailApi } from "./sail";
import { Sandboxes } from "./sandboxes";

type Call = { method: BoatMethod; path: string; options: BoatRequest };

function fakeBoat(initial: Record<string, { state: string; labels?: Record<string, string> }> = {}) {
  const sandboxes = new Map(Object.entries(initial).map(([id, sandbox]) => [id, { id, name: id, ...sandbox }]));
  const calls: Call[] = [];
  const reads = new Map<string, Array<string>>();
  const connects: string[] = [];
  const destroyed: string[] = [];
  let created = 0;
  let snapshotReads: string[] = ["saving", "ready"];
  let failConnect = false;
  let forkError: string | undefined;
  let bootState = "idle";
  const snapshotReadsLeft = new Map<string, number>();

  const notFound = (sandboxId?: string) =>
    new SandboxError({ sandboxId, reason: new SandboxNotFound({ message: "not found" }) });

  const request = (method: BoatMethod, path: string, options: BoatRequest = {}) => Effect.suspend((): Effect.Effect<unknown, SandboxError> => {
    calls.push({ method, path, options });
    const id = options.sandboxId ?? "";
    const body = (options.body ?? {}) as Record<string, unknown>;
    if (method === "POST" && path === "/sandboxes") {
      created += 1;
      const sandbox = { id: `boat-${created}`, name: typeof body.name === "string" ? body.name : "", state: "provisioned", labels: body.labels as Record<string, string> };
      sandboxes.set(sandbox.id, sandbox);
      reads.set(sandbox.id, [bootState]);
      return Effect.succeed({ sandbox });
    }
    if (method === "POST" && path === "/sandboxes/{sandboxId}/fork") {
      if (forkError) return Effect.fail(new SandboxError({ sandboxId: id, reason: new SandboxProviderFailure({ message: forkError }) }));
      const sandbox = { id: `${id}-fork`, name: "fork", state: "provisioned", labels: {} };
      sandboxes.set(sandbox.id, sandbox);
      reads.set(sandbox.id, ["ready"]);
      return Effect.succeed({ sandbox });
    }
    if (method === "POST" && path === "/saved-snapshots") return Effect.succeed({ status: "saving" });
    if (method === "GET" && path === "/saved-snapshots/{name}") {
      const status = snapshotReads.shift() ?? "ready";
      return Effect.succeed({ snapshot: { status, error: status === "failed" ? "disk full" : undefined } });
    }
    const sandbox = sandboxes.get(id);
    if (!sandbox) return Effect.fail(notFound(id));
    if (method === "GET" && path === "/sandboxes/{sandboxId}") {
      const next = reads.get(id)?.shift();
      if (next) sandbox.state = next;
      return Effect.succeed({ sandbox });
    }
    if (method === "GET" && path === "/sandboxes/{sandboxId}/snapshots/latest") {
      const pending = snapshotReadsLeft.get(id) ?? 0;
      snapshotReadsLeft.set(id, pending - 1);
      return Effect.map(Clock.currentTimeMillis, (now) => ({
        snapshot: { createdAt: new Date(pending <= 0 ? now : now - 60_000).toISOString() },
      }));
    }
    if (method === "POST" && path === "/sandboxes/{sandboxId}/resume") {
      sandbox.state = "provisioning";
      reads.set(id, ["provisioning", "ready"]);
      return Effect.succeed({ ok: true });
    }
    if (method === "PATCH") return Effect.succeed({ ok: true });
    if (method === "POST" && path === "/sandboxes/{sandboxId}/host") {
      return Effect.succeed({ url: `https://${id}-${String(body.port)}.on.boat.dev?_token=secret` });
    }
    return Effect.fail(new SandboxError({ sandboxId: id, reason: new SandboxProviderFailure({ message: `${method} ${path}` }) }));
  });

  const layer = Sandboxes.layerNoDeps.pipe(Layer.provide(Layer.mergeAll(SailApi.layer, BoxComputeApi.layer, BrunyApi.layer)), Layer.provide(Layer.succeed(BoatApi, BoatApi.of({
    request,
    connect: (sandboxId) => Effect.suspend(() => {
      connects.push(sandboxId);
      if (failConnect) return Effect.fail(new SandboxError({ sandboxId, reason: new SandboxProviderFailure({ message: "no route" }) }));
      return Effect.succeed({ id: sandboxId, labels: {} } as unknown as SdkSandboxHandle);
    }),
    destroy: (sandboxId) => Effect.sync(() => {
      destroyed.push(sandboxId);
      sandboxes.delete(sandboxId);
    }),
  }))));

  return {
    layer,
    calls,
    connects,
    destroyed,
    reads,
    sandboxes,
    snapshotStatuses: (statuses: string[]) => {
      snapshotReads = statuses;
    },
    failConnect: () => {
      failConnect = true;
    },
    failFork: (message: string) => {
      forkError = message;
    },
    failBoot: () => {
      bootState = "error";
    },
    snapshotsAfter: (sandboxId: string, reads: number) => {
      snapshotReadsLeft.set(sandboxId, reads);
    },
    posted: (path: string) => calls.filter((call) => call.method === "POST" && call.path === path),
  };
}

describe("Sandboxes on Boat", () => {
  it.effect("creates a private sandbox without the account's environment and waits until it runs", () => {
    const boat = fakeBoat();
    return Effect.gen(function* () {
      const sandboxes = yield* Sandboxes;
      const handle = yield* sandboxes.create({ backend: "boat", name: "multibox-widget", labels: { multiboxProject: "p1" }, snapshot: "setup-1" });

      assert.strictEqual(handle.id, "boat-1");
      expect(handle.labels).toEqual({ multiboxProject: "p1" });
      expect(boat.posted("/sandboxes")[0]!.options.body).toEqual({
        noEnv: true,
        visibility: "private",
        monitoring: false,
        snapshots: true,
        ttlSeconds: 120,
        name: "multibox-widget",
        labels: { multiboxProject: "p1" },
        from: "setup-1",
      });
      expect(boat.connects).toEqual(["boat-1"]);
    }).pipe(Effect.provide(boat.layer));
  });

  it.effect("notices a machine that boots quickly without waiting out a long poll", () => {
    const boat = fakeBoat({ quick: { state: "provisioning" } });
    boat.reads.set("quick", ["provisioning", "provisioning", "ready"]);
    return Effect.gen(function* () {
      const sandboxes = yield* Sandboxes;
      const quick = yield* Effect.forkChild(sandboxes.start("quick"));
      yield* advance(300);
      assert.strictEqual((yield* Fiber.join(quick)).id, "quick");
    }).pipe(Effect.provide(boat.layer));
  });

  it.effect("deletes a new sandbox that never starts", () => {
    const boat = fakeBoat();
    boat.failBoot();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(Sandboxes.use((sandboxes) => sandboxes.create({ backend: "boat" })));
      assert.strictEqual(error.reason._tag, "SandboxRuntimeNotStartedError");
      expect(boat.destroyed).toEqual(["boat-1"]);
      expect(boat.connects).toEqual([]);
    }).pipe(Effect.provide(boat.layer));
  });

  it.effect("shares one connection across concurrent connects and keeps it awake by renewing the idle timer", () => {
    const boat = fakeBoat({ "boat-a": { state: "idle" } });
    return Effect.gen(function* () {
      const sandboxes = yield* Sandboxes;
      const [first, , session] = yield* Effect.all([
        sandboxes.connect("boat-a"),
        sandboxes.connect("boat-a"),
        sandboxes.session({ sandboxId: "boat-a", workDir: "/home/user/repo" }),
      ], { concurrency: "unbounded" });
      expect(boat.connects).toEqual(["boat-a"]);
      expect(session.sandbox).toBe(first);
      expect(session.sdk).toBe(first.sdk);
      assert.strictEqual(session.workDir, "/home/user/repo");

      yield* first.keepAlive;
      expect(boat.calls.at(-1)).toMatchObject({ method: "PATCH", options: { sandboxId: "boat-a", body: { ttlSeconds: 120 } } });
    }).pipe(Effect.provide(boat.layer));
  });

  it.effect("forks a machine only from a snapshot started after the fork was asked for, and hosts ports", () => {
    const boat = fakeBoat({ "boat-a": { state: "idle" } });
    boat.snapshotsAfter("boat-a", 2);
    return Effect.gen(function* () {
      const sandboxes = yield* Sandboxes;
      const forking = yield* Effect.forkChild(sandboxes.fork("boat-a"));
      yield* advance(2_000);
      expect(boat.posted("/sandboxes/{sandboxId}/fork")).toEqual([]);
      yield* advance(4_000);
      const fork = yield* Fiber.join(forking);
      assert.strictEqual(fork.id, "boat-a-fork");
      expect(boat.posted("/sandboxes/{sandboxId}/fork")[0]!.options.body).toEqual({ noEnv: true, visibility: "private", monitoring: false, ttlSeconds: 120 });
      assert.strictEqual(yield* sandboxes.hostPort("boat-a", 7681), "https://boat-a-7681.on.boat.dev?_token=secret");
    }).pipe(Effect.provide(boat.layer));
  });
});

describe("routing by backend", () => {
  it.effect("sends each id prefix to its own backend and asks for that backend's key", () => {
    const boat = fakeBoat();
    return Effect.gen(function* () {
      const sandboxes = yield* Sandboxes;
      for (const [id, label] of [["bc:sbx_1", "BoxCompute"], ["bruny:7f1c", "Bruny"], ["sail:sb_1", "Sail"]] as const) {
        const error = yield* Effect.flip(sandboxes.status(id));
        assert.strictEqual(error.reason._tag, "SandboxRefused");
        expect(error.message).toBe(`Add your ${label} API key in Settings to use ${label} sandboxes.`);
      }
      const created = yield* Effect.flip(sandboxes.create({ backend: "boxcompute" }));
      expect(created.message).toContain("BoxCompute API key");
      expect(boat.calls).toEqual([]);
    }).pipe(Effect.provide(boat.layer));
  });

  it.effect("refuses what a backend leaves out before reaching it", () => {
    const boat = fakeBoat();
    return Effect.gen(function* () {
      const sandboxes = yield* Sandboxes;
      expect(yield* sandboxes.supports("boat", "fork")).toBe(true);
      expect(yield* sandboxes.supports("sail", "snapshot")).toBe(true);
      for (const backend of ["boxcompute", "bruny"] as const) {
        for (const feature of ["fork", "snapshot"] as const) expect(yield* sandboxes.supports(backend, feature)).toBe(false);
      }
      for (const sandboxId of ["bc:sbx_1", "bruny:7f1c"]) {
        for (const surface of ["desktop", "browser", "terminal"] as const) {
          expect((yield* Effect.flip(sandboxes.previewRoute(sandboxId, surface))).reason._tag).toBe("SandboxRefused");
        }
      }
      const fork = yield* Effect.flip(sandboxes.fork("bc:sbx_1"));
      expect(fork.message).toBe("BoxCompute sandboxes can't be forked, so this thread can't start from its parent's machine.");
      const snapshot = yield* Effect.flip(sandboxes.snapshot("bruny:7f1c", "setup"));
      expect(snapshot.message).toBe("Bruny sandboxes can't save snapshots.");
      yield* sandboxes.deleteSnapshot("bruny:anything");
      expect(boat.calls).toEqual([]);
    }).pipe(Effect.provide(boat.layer));
  });

  it.effect("boots from a snapshot only on the backend that took it", () => {
    const boat = fakeBoat();
    return Effect.gen(function* () {
      yield* Sandboxes.use((sandboxes) => sandboxes.create({ backend: "boat", snapshot: "sail:sbcp_1" }));
      expect(boat.posted("/sandboxes")[0]!.options.body).toMatchObject({ from: undefined });
    }).pipe(Effect.provide(boat.layer));
  });
});

describe("connecting to a machine", () => {
  it.effect("connects again after the machine is deleted instead of reusing the cached connection", () => {
    const boat = fakeBoat({ "boat-a": { state: "idle" } });
    return Effect.gen(function* () {
      const sandboxes = yield* Sandboxes;
      yield* sandboxes.connect("boat-a");
      yield* sandboxes.delete("boat-a");
      expect(boat.destroyed).toEqual(["boat-a"]);
      const error = yield* Effect.flip(sandboxes.connect("boat-a"));
      assert.strictEqual(error.reason._tag, "SandboxNotFound");
    }).pipe(Effect.provide(boat.layer));
  });
});

describe("forking a Boat machine", () => {
  it.effect("forks a stopped machine at once, without starting it, and labels the copy", () => {
    const boat = fakeBoat({ "boat-a": { state: "archived" } });
    boat.snapshotsAfter("boat-a", 1_000);
    return Effect.gen(function* () {
      const fork = yield* Sandboxes.use((sandboxes) => sandboxes.fork("boat-a", { labels: { multiboxProject: "p1" } }));
      assert.strictEqual(fork.id, "boat-a-fork");
      expect(boat.posted("/sandboxes/{sandboxId}/resume")).toEqual([]);
      expect(boat.posted("/sandboxes/{sandboxId}/fork")[0]!.options.body).toMatchObject({ labels: { multiboxProject: "p1" } });
    }).pipe(Effect.provide(boat.layer));
  });

  it.effect("accepts a snapshot that is recent enough for the caller", () => {
    const boat = fakeBoat({ "boat-a": { state: "idle" } });
    boat.snapshotsAfter("boat-a", 1_000);
    return Effect.gen(function* () {
      yield* advance(120_000);
      const fork = yield* Sandboxes.use((sandboxes) => sandboxes.fork("boat-a", { since: 30_000 }));
      assert.strictEqual(fork.id, "boat-a-fork");
    }).pipe(Effect.provide(boat.layer));
  });

  it.effect("reports a machine whose disk Boat has expired as gone", () => {
    const boat = fakeBoat({ "boat-a": { state: "archived" } });
    boat.failFork("Boat request failed (HTTP 409 snapshot_data_expired): conflict.");
    return Effect.gen(function* () {
      const error = yield* Effect.flip(Sandboxes.use((sandboxes) => sandboxes.fork("boat-a")));
      assert.strictEqual(error.reason._tag, "SandboxNotFound");
    }).pipe(Effect.provide(boat.layer));
  });
});

describe("Boat provider for Sandbox SDK", () => {
  it("attaches to sandboxes Multibox created through Boat's API, not only SDK-named ones", async () => {
    const request = vi.fn(async () => ({
      sandbox: { id: "bx_1", name: "multibox-p1", state: "idle", labels: { "multibox-project-id": "p1" }, createdAt: "2026-11-28T21:06:41.829Z" },
    }));
    const base = {
      api: { request },
      connect: async () => {
        throw new Error("Sandbox has no valid SDK metadata");
      },
    } as unknown as Parameters<typeof attachableBoat>[0];

    expect(await attachableBoat(base).connect("bx_1")).toEqual({
      id: "bx_1",
      labels: { "multibox-project-id": "p1" },
      state: "running",
      createdAt: Date.parse("2026-11-28T21:06:41.829Z"),
    });
    expect(request).toHaveBeenCalledWith("GET", "/sandboxes/{sandboxId}", { params: { sandboxId: "bx_1" } });
  });
});
