import { nativeSandboxId } from "@multibox/shared/sandbox-backends";
import { connectSandbox } from "@opencoredev/sandbox-sdk";
import { Context, Effect, Layer } from "effect";

import { apiKeyAccounts, apiKeyCall, type ApiKeyAccounts } from "./api-keys";
import type { SandboxBackend } from "./backend";
import { decodeSandbox, makeBoxComputeClient, type BoxComputeClient } from "./boxcompute-api";
import {
  boxComputeInfo,
  boxComputeProvider,
  isBoxComputeAwake,
  isBoxComputeRunning,
  lookupBoxComputeSandbox,
  waitUntilRunning,
  workspacePath,
  WORKSPACE,
  type BoxComputeProvider,
} from "./boxcompute-provider";
import { SandboxError, SandboxFileTooLarge, SandboxRefused, SandboxRuntimeNotStartedError } from "./errors";
import type { SandboxHandle, SandboxStatus } from "./handle";
import { bashProvider, sdkCall } from "./sdk-attach";

const FILE_LIMIT_BYTES = 5 * 1024 * 1024;

export interface BoxComputeAccount {
  readonly client: BoxComputeClient;
  readonly provider: BoxComputeProvider;
}

const boxComputeCall = apiKeyCall("boxcompute");

export class BoxComputeApi extends Context.Service<BoxComputeApi, ApiKeyAccounts<BoxComputeAccount>>()("@multibox/agent/sandbox/BoxComputeApi") {
  static readonly make = (fetch?: typeof globalThis.fetch) => BoxComputeApi.of(apiKeyAccounts("boxcompute", (apiKey): BoxComputeAccount => {
    const client = makeBoxComputeClient({ apiKey, fetch });
    return { client, provider: boxComputeProvider(client) };
  }));

  static readonly layer = Layer.sync(BoxComputeApi, () => BoxComputeApi.make());
}

export function boxComputeBackend(api: BoxComputeApi["Service"]): SandboxBackend {
  const sandboxPath = (sandboxId: string) => `/sandboxes/${encodeURIComponent(nativeSandboxId("boxcompute", sandboxId))}`;

  const handle = Effect.fnUntraced(function* (account: BoxComputeAccount, sandboxId: string, labels: Readonly<Record<string, string>>) {
    const box = yield* sdkCall(sandboxId, () => connectSandbox(bashProvider(account.provider), sandboxId, { recoverSecrets: false }));
    return {
      id: sandboxId,
      name: undefined,
      labels,
      keepAlive: boxComputeCall(sandboxId, () => account.client.json("GET", `${sandboxPath(sandboxId)}/files/stat`, {
        query: { path: WORKSPACE },
        sandboxId,
      })).pipe(Effect.asVoid),
      sdk: box,
    } satisfies SandboxHandle;
  });

  const read = (account: BoxComputeAccount, sandboxId: string) =>
    boxComputeCall(sandboxId, () => lookupBoxComputeSandbox(account.client, sandboxId));

  const notStarted = (sandboxId: string, state: string | undefined) =>
    new SandboxError({ sandboxId, reason: new SandboxRuntimeNotStartedError(state) });

  return {
    label: "BoxCompute",
    create: (options) => Effect.gen(function* () {
      const account = yield* api.account;
      if (options.snapshot) {
        return yield* new SandboxError({ reason: new SandboxRefused({ message: "BoxCompute sandboxes can't start from a snapshot." }) });
      }
      const info = yield* boxComputeCall(undefined, () => account.provider.create({ labels: options.labels ?? {} }));
      return yield* handle(account, info.id, info.labels).pipe(
        Effect.onError(() => boxComputeCall(info.id, () => account.provider.destroy(info.id)).pipe(Effect.ignore)),
      );
    }),
    start: (sandboxId) => Effect.gen(function* () {
      const account = yield* api.account;
      let box = yield* read(account, sandboxId);
      if (!isBoxComputeAwake(box.state)) {
        const started = yield* boxComputeCall(sandboxId, () => account.client.json("POST", `${sandboxPath(sandboxId)}/start`, {
          body: {},
          idempotencyKey: `multibox-start-${crypto.randomUUID()}`,
          sandboxId,
        }));
        box = decodeSandbox(started).sandbox;
      }
      box = yield* boxComputeCall(sandboxId, () => waitUntilRunning(account.client, sandboxId, box));
      return yield* handle(account, sandboxId, boxComputeInfo(box).labels);
    }),
    status: (sandboxId) => Effect.gen(function* () {
      const account = yield* api.account;
      return yield* read(account, sandboxId).pipe(
        Effect.map((box): SandboxStatus => ({ status: isBoxComputeAwake(box.state) ? "started" : "stopped", rawState: box.state })),
        Effect.catchReason("SandboxError", "SandboxNotFound", () => Effect.succeed<SandboxStatus>({ status: "unknown", rawState: "deleted" })),
      );
    }),
    inspect: (sandboxId) => Effect.gen(function* () {
      const account = yield* api.account;
      const box = yield* read(account, sandboxId);
      if (!isBoxComputeRunning(box.state)) return yield* notStarted(sandboxId, box.state);
      return yield* handle(account, sandboxId, boxComputeInfo(box).labels);
    }),
    delete: (sandboxId) => Effect.flatMap(api.account, (account) => boxComputeCall(sandboxId, () => account.provider.destroy(sandboxId))),
    readFile: (sandboxId, path) => Effect.gen(function* () {
      const account = yield* api.account;
      const box = yield* read(account, sandboxId);
      if (!isBoxComputeRunning(box.state)) return yield* notStarted(sandboxId, box.state);
      const mapped = workspacePath(path);
      const result = mapped
        ? yield* boxComputeCall(sandboxId, () => account.client.readFile(nativeSandboxId("boxcompute", sandboxId), mapped, FILE_LIMIT_BYTES))
        : yield* boxComputeCall(sandboxId, async () => {
          const bytes = await account.provider.files.read(sandboxId, path);
          return { bytes, complete: bytes.length <= FILE_LIMIT_BYTES };
        });
      if (!result.complete) {
        return yield* new SandboxError({ sandboxId, reason: new SandboxFileTooLarge({ message: "This file is over 5 MB." }) });
      }
      return result.bytes;
    }),
  };
}
