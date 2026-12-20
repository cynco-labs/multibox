import { connectSandbox } from "@opencoredev/sandbox-sdk";
import type { SandboxInfo } from "@opencoredev/sandbox-sdk/provider";
import { Context, Effect, Layer } from "effect";

import { apiKeyAccounts, apiKeyCall, type ApiKeyAccounts } from "./api-keys";
import type { SandboxBackend } from "./backend";
import { SandboxError, SandboxFileTooLarge, SandboxRuntimeNotStartedError } from "./errors";
import type { SandboxHandle, SandboxStatus } from "./handle";
import { makeSailClient, type SailClient } from "./sail-api";
import { isAwake, lookupSailbox, nativeSailId, sailboxInfo, sailProvider, type SailProvider } from "./sail-provider";
import { bashProvider, sdkCall } from "./sdk-attach";

const FILE_LIMIT_BYTES = 5 * 1024 * 1024;
const FORK_CHECKPOINT_MS = 60 * 60_000;
const STARTED = new Set(["creating", "running", "resuming"]);

export interface SailAccount {
  readonly client: SailClient;
  readonly provider: SailProvider;
}

const sailCall = apiKeyCall("sail");

export class SailApi extends Context.Service<SailApi, ApiKeyAccounts<SailAccount>>()("@multibox/agent/sandbox/SailApi") {
  static readonly make = (fetch?: typeof globalThis.fetch) => SailApi.of(apiKeyAccounts("sail", (apiKey): SailAccount => {
    const client = makeSailClient({ apiKey, fetch });
    return { client, provider: sailProvider(client) };
  }));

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
      sdk: box,
    } satisfies SandboxHandle;
  });

  const read = (account: SailAccount, sandboxId: string) => sailCall(sandboxId, () => lookupSailbox(account.client, sandboxId));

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

  return {
    label: "Sail",
    relays: ["desktop", "terminal"],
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
      if (!isAwake(box.status)) {
        return yield* new SandboxError({ sandboxId, reason: new SandboxRuntimeNotStartedError(box.status) });
      }
      return yield* handle(account, sailboxInfo(box));
    }),
    delete: (sandboxId) => Effect.flatMap(api.account, (account) => sailCall(sandboxId, () => account.provider.destroy(sandboxId))),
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
