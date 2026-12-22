import { sandboxBackendOf, type SandboxBackendName } from "@kael/shared/sandbox-backends";
import { Cache, Context, Duration, Effect, Exit, Layer } from "effect";

import type { PortAccess, SandboxBackend } from "./backend";
import { BoatApi, boatBackend, type SandboxStreamSurface } from "./boat";
import { BoxComputeApi, boxComputeBackend } from "./boxcompute";
import { brunyBackend } from "./bruny";
import { daytonaBackend } from "./daytona";
import { e2bBackend } from "./e2b";
import { SandboxError, SandboxRefused } from "./errors";
import { freestyleBackend } from "./freestyle";
import {
  sandboxSession,
  type CreateSandboxOptions,
  type ForkSandboxOptions,
  type PreviewRoute,
  type PreviewSurface,
  type SandboxFeature,
  type SandboxHandle,
  type SandboxSession,
  type SandboxSessionOptions,
  type SandboxStatus,
} from "./handle";
import { SailApi, sailBackend } from "./sail";

const CONNECTION_CACHE = Duration.seconds(5);
const CACHE_CAPACITY = 1_024;

const UNSUPPORTED: Record<PreviewSurface | "ports" | SandboxFeature, (label: string) => string> = {
  desktop: (label) => `${label} sandboxes don't have a live desktop in Kael yet.`,
  browser: (label) => `${label} sandboxes don't have a live browser in Kael yet.`,
  terminal: (label) => `${label} sandboxes can't open a terminal in Kael yet.`,
  ports: (label) => `${label} sandboxes can't share ports in Kael yet.`,
  fork: (label) => `${label} sandboxes can't be forked, so this thread can't start from its parent's machine.`,
  snapshot: (label) => `${label} sandboxes can't save snapshots.`,
};

const supportsFeature = (backend: SandboxBackend, feature: SandboxFeature) =>
  feature === "fork" ? backend.fork !== undefined : backend.snapshot !== undefined && backend.deleteSnapshot !== undefined;

export class Sandboxes extends Context.Service<Sandboxes, {
  create(options: CreateSandboxOptions): Effect.Effect<SandboxHandle, SandboxError>;
  fork(sandboxId: string, options?: ForkSandboxOptions): Effect.Effect<SandboxHandle, SandboxError>;
  snapshot(sandboxId: string, name: string): Effect.Effect<string, SandboxError>;
  deleteSnapshot(name: string): Effect.Effect<void, SandboxError>;
  start(sandboxId: string): Effect.Effect<SandboxHandle, SandboxError>;
  status(sandboxId: string): Effect.Effect<SandboxStatus, SandboxError>;
  inspect(sandboxId: string): Effect.Effect<SandboxHandle, SandboxError>;
  delete(sandboxId: string): Effect.Effect<void, SandboxError>;
  connect(sandboxId: string): Effect.Effect<SandboxHandle, SandboxError>;
  session(options: SandboxSessionOptions): Effect.Effect<SandboxSession, SandboxError>;
  supports(backend: SandboxBackendName, feature: SandboxFeature): Effect.Effect<boolean>;
  previewRoute(sandboxId: string, surface: PreviewSurface): Effect.Effect<PreviewRoute, SandboxError>;
  streamUrl(sandboxId: string, surface: SandboxStreamSurface): Effect.Effect<string, SandboxError>;
  hostPort(sandboxId: string, port: number): Effect.Effect<string, SandboxError>;
  portAccess(sandboxId: string, port: number): Effect.Effect<PortAccess, SandboxError>;
  readFile(sandboxId: string, path: string): Effect.Effect<Uint8Array, SandboxError>;
}>()("@kael/agent/sandbox/Sandboxes") {
  static readonly layerNoDeps = Layer.effect(Sandboxes, Effect.gen(function* () {
    const backends: Record<SandboxBackendName, SandboxBackend> = {
      boat: boatBackend(yield* BoatApi),
      sail: sailBackend(yield* SailApi),
      boxcompute: boxComputeBackend(yield* BoxComputeApi),
      bruny: brunyBackend(),
      e2b: e2bBackend(),
      daytona: daytonaBackend(),
      freestyle: freestyleBackend(),
    };
    const backend = (id: string) => backends[sandboxBackendOf(id)];

    const create = (options: CreateSandboxOptions) => {
      const chosen = backends[options.backend];
      const snapshot = options.snapshot && sandboxBackendOf(options.snapshot) === options.backend ? options.snapshot : undefined;
      return chosen.create({ backend: options.backend, name: options.name, labels: options.labels, snapshot });
    };

    const connections = yield* Cache.makeWith((sandboxId: string) => backend(sandboxId).start(sandboxId), {
      capacity: CACHE_CAPACITY,
      timeToLive: (exit) => Exit.isSuccess(exit) ? CONNECTION_CACHE : Duration.zero,
    });
    const connect = (sandboxId: string) => Cache.get(connections, sandboxId);

    const refuse = (sandboxId: string, missing: PreviewSurface | "ports" | SandboxFeature) =>
      new SandboxError({ sandboxId, reason: new SandboxRefused({ message: UNSUPPORTED[missing](backend(sandboxId).label) }) });

    const previewRoute = (sandboxId: string, surface: PreviewSurface): Effect.Effect<PreviewRoute, SandboxError> => {
      const chosen = backend(sandboxId);
      if (surface === "terminal" ? chosen.hostPort : chosen.streamUrl) return Effect.succeed("hosted");
      if (chosen.relays?.includes(surface)) return Effect.succeed("relayed");
      return Effect.fail(refuse(sandboxId, surface));
    };

    return Sandboxes.of({
      create: (options) => create(options).pipe(Effect.withSpan("Sandboxes.create", { attributes: { "sandbox.backend": options.backend } })),
      fork: (sandboxId, options = {}) => {
        const chosen = backend(sandboxId);
        return (chosen.fork ? chosen.fork(sandboxId, options) : Effect.fail(refuse(sandboxId, "fork")))
          .pipe(Effect.withSpan("Sandboxes.fork"));
      },
      snapshot: (sandboxId, name) => {
        const chosen = backend(sandboxId);
        return (chosen.snapshot ? chosen.snapshot(sandboxId, name) : Effect.fail(refuse(sandboxId, "snapshot")))
          .pipe(Effect.withSpan("Sandboxes.snapshot"));
      },
      deleteSnapshot: (name) => {
        const chosen = backend(name);
        return (chosen.deleteSnapshot ? chosen.deleteSnapshot(name) : Effect.void).pipe(Effect.withSpan("Sandboxes.deleteSnapshot"));
      },
      start: (sandboxId) => backend(sandboxId).start(sandboxId).pipe(Effect.withSpan("Sandboxes.start")),
      status: (sandboxId) => backend(sandboxId).status(sandboxId).pipe(Effect.withSpan("Sandboxes.status")),
      inspect: (sandboxId) => backend(sandboxId).inspect(sandboxId).pipe(Effect.withSpan("Sandboxes.inspect")),
      delete: (sandboxId) => backend(sandboxId).delete(sandboxId).pipe(
        Effect.ensuring(Cache.invalidate(connections, sandboxId)),
        Effect.withSpan("Sandboxes.delete"),
      ),
      connect: (sandboxId) => connect(sandboxId).pipe(Effect.withSpan("Sandboxes.connect")),
      session: ({ sandboxId, workDir }) =>
        connect(sandboxId).pipe(Effect.map((sandbox) => sandboxSession(sandbox, workDir)), Effect.withSpan("Sandboxes.session")),
      supports: (name, feature) => Effect.succeed(supportsFeature(backends[name], feature)),
      previewRoute,
      streamUrl: (sandboxId, surface) => {
        const chosen = backend(sandboxId);
        return (chosen.streamUrl ? chosen.streamUrl(sandboxId, surface) : Effect.fail(refuse(sandboxId, surface)))
          .pipe(Effect.withSpan("Sandboxes.streamUrl"));
      },
      hostPort: (sandboxId, port) => {
        const chosen = backend(sandboxId);
        return (chosen.hostPort ? chosen.hostPort(sandboxId, port) : Effect.fail(refuse(sandboxId, "ports")))
          .pipe(Effect.withSpan("Sandboxes.hostPort"));
      },
      portAccess: (sandboxId, port) => {
        const chosen = backend(sandboxId);
        return (chosen.portAccess ? chosen.portAccess(sandboxId, port) : Effect.fail(refuse(sandboxId, "ports")))
          .pipe(Effect.withSpan("Sandboxes.portAccess"));
      },
      readFile: (sandboxId, path) => backend(sandboxId).readFile(sandboxId, path).pipe(Effect.withSpan("Sandboxes.readFile")),
    });
  }));

  static readonly layer = this.layerNoDeps.pipe(
    Layer.provide(Layer.mergeAll(BoatApi.layer, SailApi.layer, BoxComputeApi.layer)),
  );
}
