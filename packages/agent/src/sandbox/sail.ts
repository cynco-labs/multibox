import { connectSandbox, SandboxError as SdkError } from "@opencoredev/sandbox-sdk";
import type { SandboxInfo } from "@opencoredev/sandbox-sdk/provider";
import { Context, Effect, Layer, Option, Schema } from "effect";

import type { SandboxBackend } from "./backend";
import {
  SandboxError,
  SandboxFileNotFound,
  SandboxFileTooLarge,
  SandboxNotFound,
  SandboxRefused,
  SandboxRuntimeNotStartedError,
} from "./errors";
import type { SandboxHandle, SandboxStatus } from "./handle";
import { makeSailClient, type SailClient } from "./sail-api";
import { SailCredentials, type SailKeySource } from "./sail-credentials";
import { isGone, nativeSailId, Sailbox, sailboxInfo, sailProvider, type SailProvider } from "./sail-provider";
import { bashProvider, sdkCall, sdkReason } from "./sdk-attach";

const FILE_LIMIT_BYTES = 5 * 1024 * 1024;
const FORK_CHECKPOINT_MS = 60 * 60_000;
const AWAKE = new Set(["creating", "running", "resuming", "sleeping"]);
const STARTED = new Set(["creating", "running", "resuming"]);

const decodeSailbox = Schema.decodeUnknownEffect(Sailbox);

export interface SailAccount {
  readonly client: SailClient;
  readonly provider: SailProvider;
}

const notConnected = new SandboxError({
  reason: new SandboxRefused({ message: "Add your Sail API key in Settings to use Sail sandboxes." }),
});

function sailError(sandboxId: string | undefined, cause: unknown) {
  if (cause instanceof SdkError && cause.code === "auth") {
    return new SandboxError({
      sandboxId,
      reason: new SandboxRefused({ message: "Sail rejected your API key. Update it in Settings." }),
    });
  }
  if (cause instanceof SdkError && cause.code === "file_not_found") {
    return new SandboxError({ sandboxId, reason: new SandboxFileNotFound({ message: "There is no file at this path." }) });
  }
  return new SandboxError({ sandboxId, reason: sdkReason(cause) });
}

function sailCall<A>(sandboxId: string | undefined, operation: () => PromiseLike<A>) {
  return Effect.tryPromise({ try: async () => await operation(), catch: (cause) => sailError(sandboxId, cause) });
}

export class SailApi extends Context.Service<SailApi, {
  readonly connected: Effect.Effect<boolean, SandboxError>;
  readonly account: Effect.Effect<SailAccount, SandboxError>;
}>()("@multibox/agent/sandbox/SailApi") {
  static readonly make = (fetch?: typeof globalThis.fetch) => {
    const accounts = new WeakMap<SailKeySource, Option.Option<SailAccount>>();

    const resolve = Effect.fnUntraced(function* (source: SailKeySource) {
      const known = accounts.get(source);
      if (known) return known;
      const account = Option.map(yield* source, (apiKey): SailAccount => {
        const client = makeSailClient({ apiKey, fetch });
        return { client, provider: sailProvider(client) };
      });
      accounts.set(source, account);
      return account;
    });

    const current = Effect.gen(function* () {
      const source = yield* SailCredentials;
      return Option.isSome(source) ? yield* resolve(source.value) : Option.none<SailAccount>();
    });

    return SailApi.of({
      connected: Effect.map(current, Option.isSome),
      account: Effect.flatMap(current, Option.match({ onNone: () => Effect.fail(notConnected), onSome: Effect.succeed })),
    });
  };

  static readonly layer = Layer.sync(SailApi, () => SailApi.make());
}

export function sailBackend(api: SailApi["Service"]): SandboxBackend {
  const handle = Effect.fnUntraced(function* (account: SailAccount, info: SandboxInfo) {
    const box = yield* sdkCall(info.id, () => connectSandbox(bashProvider(account.provider), info.id, { recoverSecrets: false }));
    return {
      id: info.id,
      name: undefined,
      labels: info.labels,
      keepAlive: Effect.void,
      attach: Effect.succeed(box),
    } satisfies SandboxHandle;
  });

  const read = Effect.fnUntraced(function* (account: SailAccount, sandboxId: string) {
    const response = yield* sailCall(sandboxId, () => account.client.json("GET", `/sailboxes/${encodeURIComponent(nativeSailId(sandboxId))}`, { sandboxId }));
    const box = yield* decodeSailbox(response).pipe(Effect.mapError((cause) => sailError(sandboxId, cause)));
    if (isGone(box.status)) {
      return yield* new SandboxError({ sandboxId, reason: new SandboxNotFound({ message: "This Sail sandbox has ended." }) });
    }
    return box;
  });

  const createFrom = Effect.fnUntraced(function* (account: SailAccount, labels: Record<string, string>, from?: string) {
    const info = yield* sailCall(undefined, () => account.provider.create({ labels, ...(from && { from }) }));
    return yield* handle(account, info).pipe(
      Effect.onError(() => sailCall(info.id, () => account.provider.destroy(info.id)).pipe(Effect.ignore)),
    );
  });

  const deleteCheckpoint = (account: SailAccount, ref: string) =>
    sailCall(undefined, () => account.provider.deleteSnapshot(ref)).pipe(Effect.asVoid);

  const start = Effect.fnUntraced(function* (sandboxId: string) {
    const account = yield* api.account;
    const box = yield* read(account, sandboxId);
    if (!STARTED.has(box.status ?? "")) {
      yield* sailCall(sandboxId, () => account.client.json("POST", `/sailboxes/${encodeURIComponent(nativeSailId(sandboxId))}/resume`, { body: {}, sandboxId }));
    }
    return yield* handle(account, { ...sailboxInfo(box), state: "running" });
  });

  const unavailable = (sandboxId: string, message: string) =>
    Effect.fail(new SandboxError({ sandboxId, reason: new SandboxRefused({ message }) }));

  return {
    create: (options) => Effect.flatMap(api.account, (account) => createFrom(account, options.labels ?? {}, options.snapshot)),
    fork: (sandboxId, options = {}) => Effect.gen(function* () {
      const account = yield* api.account;
      yield* read(account, sandboxId);
      const checkpoint = yield* sailCall(sandboxId, () => account.provider.snapshot(sandboxId, { expiresInMs: FORK_CHECKPOINT_MS }));
      return yield* createFrom(account, options.labels ?? {}, checkpoint.id).pipe(
        Effect.ensuring(deleteCheckpoint(account, checkpoint.id).pipe(Effect.ignore)),
      );
    }),
    snapshot: (sandboxId) => Effect.gen(function* () {
      const account = yield* api.account;
      return (yield* sailCall(sandboxId, () => account.provider.snapshot(sandboxId, { expiresInMs: 0 }))).id;
    }),
    deleteSnapshot: (ref) => Effect.flatMap(api.account, (account) => deleteCheckpoint(account, ref)),
    start,
    status: (sandboxId) => Effect.gen(function* () {
      const account = yield* api.account;
      return yield* read(account, sandboxId).pipe(
        Effect.map((box): SandboxStatus => ({ status: STARTED.has(box.status ?? "") ? "started" : "stopped", rawState: box.status })),
        Effect.catchReason("SandboxError", "SandboxNotFound", () => Effect.succeed<SandboxStatus>({ status: "unknown", rawState: "deleted" })),
      );
    }),
    inspect: (sandboxId) => Effect.gen(function* () {
      const account = yield* api.account;
      const box = yield* read(account, sandboxId);
      if (!AWAKE.has(box.status ?? "")) {
        return yield* new SandboxError({ sandboxId, reason: new SandboxRuntimeNotStartedError(box.status) });
      }
      return yield* handle(account, sailboxInfo(box));
    }),
    delete: (sandboxId) => Effect.flatMap(api.account, (account) => sailCall(sandboxId, () => account.provider.destroy(sandboxId))),
    streamUrl: (sandboxId) => unavailable(sandboxId, "Sail sandboxes don't have a live desktop or browser in Multibox yet."),
    hostPort: (sandboxId) => unavailable(sandboxId, "Sail sandboxes can't share ports or open a terminal in Multibox yet."),
    readFile: (sandboxId, path) => Effect.gen(function* () {
      const account = yield* api.account;
      const bytes = yield* sailCall(sandboxId, () => account.client.readFileUpTo(nativeSailId(sandboxId), path, FILE_LIMIT_BYTES));
      if (bytes === undefined) {
        return yield* new SandboxError({ sandboxId, reason: new SandboxFileTooLarge({ message: "This file is over 5 MB." }) });
      }
      return bytes;
    }),
  };
}
