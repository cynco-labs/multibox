import { Cache, Context, Duration, Effect, Exit, Layer } from "effect";

import { Keyed } from "../internal/keyed";
import type { SandboxBackend } from "./backend";
import { BoatApi, boatBackend, type SandboxStreamSurface } from "./boat";
import type { SandboxError } from "./errors";
import type {
  CreateSandboxOptions,
  ForkSandboxOptions,
  SandboxHandle,
  SandboxSession,
  SandboxSessionOptions,
  SandboxStatus,
  SdkSandboxHandle,
} from "./handle";
import { SailApi, sailBackend } from "./sail";
import { isSailId } from "./sail-provider";

const CONNECTION_CACHE = Duration.seconds(5);
const CACHE_CAPACITY = 1_024;

export interface SandboxConnection {
  readonly sandbox: SandboxHandle;
  readonly sdk: SdkSandboxHandle;
}

export class Sandboxes extends Context.Service<Sandboxes, {
  create(options: CreateSandboxOptions): Effect.Effect<SandboxHandle, SandboxError>;
  fork(sandboxId: string, options?: ForkSandboxOptions): Effect.Effect<SandboxHandle, SandboxError>;
  snapshot(sandboxId: string, name: string): Effect.Effect<string, SandboxError>;
  deleteSnapshot(name: string): Effect.Effect<void, SandboxError>;
  start(sandboxId: string): Effect.Effect<SandboxHandle, SandboxError>;
  status(sandboxId: string): Effect.Effect<SandboxStatus, SandboxError>;
  inspect(sandboxId: string): Effect.Effect<SandboxHandle, SandboxError>;
  delete(sandboxId: string): Effect.Effect<void, SandboxError>;
  connect(options: CreateSandboxOptions): Effect.Effect<SandboxConnection, SandboxError>;
  session(options: SandboxSessionOptions): Effect.Effect<SandboxSession, SandboxError>;
  streamUrl(sandboxId: string, surface: SandboxStreamSurface): Effect.Effect<string, SandboxError>;
  hostPort(sandboxId: string, port: number): Effect.Effect<string, SandboxError>;
  readFile(sandboxId: string, path: string): Effect.Effect<Uint8Array, SandboxError>;
}>()("@multibox/agent/sandbox/Sandboxes") {
  static readonly layerNoDeps = Layer.effect(Sandboxes, Effect.gen(function* () {
    const boat = boatBackend(yield* BoatApi);
    const sailApi = yield* SailApi;
    const sail = sailBackend(sailApi);
    const backend = (id: string): SandboxBackend => isSailId(id) ? sail : boat;

    const start = (sandboxId: string) => backend(sandboxId).start(sandboxId);

    const createNew = (options: CreateSandboxOptions) => Effect.flatMap(sailApi.connected, (connected) => {
      const chosen = connected ? sail : boat;
      const snapshot = options.snapshot && backend(options.snapshot) === chosen ? options.snapshot : undefined;
      return chosen.create({ name: options.name, labels: options.labels, snapshot });
    });

    const create = (options: CreateSandboxOptions) => options.sandboxId ? start(options.sandboxId) : createNew(options);

    const attach = (options: CreateSandboxOptions) =>
      Effect.flatMap(create(options), (sandbox) => Effect.map(sandbox.attach, (sdk): SandboxConnection => ({ sandbox, sdk })));

    const connections = yield* Cache.makeWith(({ payload }: Keyed<CreateSandboxOptions>) => attach(payload), {
      capacity: CACHE_CAPACITY,
      timeToLive: (exit) => Exit.isSuccess(exit) ? CONNECTION_CACHE : Duration.zero,
    });
    const connect = (options: CreateSandboxOptions) =>
      options.sandboxId ? Cache.get(connections, new Keyed(options.sandboxId, options)) : attach(options);

    const sessionConnections = yield* Cache.makeWith(({ payload }: Keyed<SandboxSessionOptions>) => connect(payload), {
      capacity: CACHE_CAPACITY,
      timeToLive: (exit) => Exit.isSuccess(exit) ? CONNECTION_CACHE : Duration.zero,
    });
    const session = (options: SandboxSessionOptions) =>
      Cache.get(sessionConnections, new Keyed(sessionKey(options), options)).pipe(
        Effect.map(({ sandbox, sdk }): SandboxSession => ({ sandbox, sdk, workDir: options.workDir })),
      );

    const forget = Effect.fnUntraced(function* (sandboxId: string) {
      yield* Cache.invalidate(connections, Keyed.forKey<CreateSandboxOptions>(sandboxId));
      for (const [key, { sandbox }] of Array.from(yield* Cache.entries(sessionConnections))) {
        if (sandbox.id === sandboxId) yield* Cache.invalidate(sessionConnections, key);
      }
    });

    return Sandboxes.of({
      create: (options) => create(options).pipe(Effect.withSpan("Sandboxes.create")),
      fork: (sandboxId, options = {}) => backend(sandboxId).fork(sandboxId, options).pipe(Effect.withSpan("Sandboxes.fork")),
      snapshot: (sandboxId, name) => backend(sandboxId).snapshot(sandboxId, name).pipe(Effect.withSpan("Sandboxes.snapshot")),
      deleteSnapshot: (name) => backend(name).deleteSnapshot(name).pipe(Effect.withSpan("Sandboxes.deleteSnapshot")),
      start: (sandboxId) => start(sandboxId).pipe(Effect.withSpan("Sandboxes.start")),
      status: (sandboxId) => backend(sandboxId).status(sandboxId).pipe(Effect.withSpan("Sandboxes.status")),
      inspect: (sandboxId) => backend(sandboxId).inspect(sandboxId).pipe(Effect.withSpan("Sandboxes.inspect")),
      delete: (sandboxId) => backend(sandboxId).delete(sandboxId).pipe(Effect.ensuring(forget(sandboxId)), Effect.withSpan("Sandboxes.delete")),
      connect: (options) => connect(options).pipe(Effect.withSpan("Sandboxes.connect")),
      session: (options) => session(options).pipe(Effect.withSpan("Sandboxes.session")),
      streamUrl: (sandboxId, surface) => backend(sandboxId).streamUrl(sandboxId, surface).pipe(Effect.withSpan("Sandboxes.streamUrl")),
      hostPort: (sandboxId, port) => backend(sandboxId).hostPort(sandboxId, port).pipe(Effect.withSpan("Sandboxes.hostPort")),
      readFile: (sandboxId, path) => backend(sandboxId).readFile(sandboxId, path).pipe(Effect.withSpan("Sandboxes.readFile")),
    });
  }));

  static readonly layer = this.layerNoDeps.pipe(Layer.provide(Layer.mergeAll(BoatApi.layer, SailApi.layer)));
}

function sessionKey({ cacheKey, sandboxId }: SandboxSessionOptions) {
  return cacheKey ?? (sandboxId ? `sandbox:${sandboxId}` : "new");
}
