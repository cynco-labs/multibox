import { Cache, Context, Duration, Effect, Exit, Layer } from "effect";

import type { SandboxBackend } from "./backend";
import { BoatApi, boatBackend, type SandboxStreamSurface } from "./boat";
import { SandboxError, SandboxRefused } from "./errors";
import {
  sandboxSession,
  type CreateSandboxOptions,
  type ForkSandboxOptions,
  type SandboxFeature,
  type SandboxHandle,
  type SandboxSession,
  type SandboxSessionOptions,
  type SandboxStatus,
} from "./handle";
import { SailApi, sailBackend } from "./sail";
import { isSailId } from "./sail-provider";

const CONNECTION_CACHE = Duration.seconds(5);
const CACHE_CAPACITY = 1_024;

const UNSUPPORTED: Record<SandboxFeature, (label: string) => string> = {
  stream: (label) => `${label} sandboxes don't have a live desktop or browser in Multibox yet.`,
  ports: (label) => `${label} sandboxes can't share ports or open a terminal in Multibox yet.`,
};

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
  requireFeature(sandboxId: string, feature: SandboxFeature): Effect.Effect<void, SandboxError>;
  streamUrl(sandboxId: string, surface: SandboxStreamSurface): Effect.Effect<string, SandboxError>;
  hostPort(sandboxId: string, port: number): Effect.Effect<string, SandboxError>;
  readFile(sandboxId: string, path: string): Effect.Effect<Uint8Array, SandboxError>;
}>()("@multibox/agent/sandbox/Sandboxes") {
  static readonly layerNoDeps = Layer.effect(Sandboxes, Effect.gen(function* () {
    const boat = boatBackend(yield* BoatApi);
    const sailApi = yield* SailApi;
    const sail = sailBackend(sailApi);
    const backend = (id: string): SandboxBackend => isSailId(id) ? sail : boat;

    const create = (options: CreateSandboxOptions) => Effect.flatMap(sailApi.connected, (connected) => {
      const chosen = connected ? sail : boat;
      const snapshot = options.snapshot && backend(options.snapshot) === chosen ? options.snapshot : undefined;
      return chosen.create({ name: options.name, labels: options.labels, snapshot });
    });

    const connections = yield* Cache.makeWith((sandboxId: string) => backend(sandboxId).start(sandboxId), {
      capacity: CACHE_CAPACITY,
      timeToLive: (exit) => Exit.isSuccess(exit) ? CONNECTION_CACHE : Duration.zero,
    });
    const connect = (sandboxId: string) => Cache.get(connections, sandboxId);

    const refuse = (sandboxId: string, feature: SandboxFeature) =>
      new SandboxError({ sandboxId, reason: new SandboxRefused({ message: UNSUPPORTED[feature](backend(sandboxId).label) }) });

    const supports = (sandboxId: string, feature: SandboxFeature) => {
      const chosen = backend(sandboxId);
      return feature === "stream" ? chosen.streamUrl !== undefined : chosen.hostPort !== undefined;
    };

    const requireFeature = (sandboxId: string, feature: SandboxFeature): Effect.Effect<void, SandboxError> =>
      supports(sandboxId, feature) ? Effect.void : Effect.fail(refuse(sandboxId, feature));

    return Sandboxes.of({
      create: (options) => create(options).pipe(Effect.withSpan("Sandboxes.create")),
      fork: (sandboxId, options = {}) => backend(sandboxId).fork(sandboxId, options).pipe(Effect.withSpan("Sandboxes.fork")),
      snapshot: (sandboxId, name) => backend(sandboxId).snapshot(sandboxId, name).pipe(Effect.withSpan("Sandboxes.snapshot")),
      deleteSnapshot: (name) => backend(name).deleteSnapshot(name).pipe(Effect.withSpan("Sandboxes.deleteSnapshot")),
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
      requireFeature,
      streamUrl: (sandboxId, surface) => {
        const chosen = backend(sandboxId);
        return (chosen.streamUrl ? chosen.streamUrl(sandboxId, surface) : Effect.fail(refuse(sandboxId, "stream")))
          .pipe(Effect.withSpan("Sandboxes.streamUrl"));
      },
      hostPort: (sandboxId, port) => {
        const chosen = backend(sandboxId);
        return (chosen.hostPort ? chosen.hostPort(sandboxId, port) : Effect.fail(refuse(sandboxId, "ports")))
          .pipe(Effect.withSpan("Sandboxes.hostPort"));
      },
      readFile: (sandboxId, path) => backend(sandboxId).readFile(sandboxId, path).pipe(Effect.withSpan("Sandboxes.readFile")),
    });
  }));

  static readonly layer = this.layerNoDeps.pipe(Layer.provide(Layer.mergeAll(BoatApi.layer, SailApi.layer)));
}
