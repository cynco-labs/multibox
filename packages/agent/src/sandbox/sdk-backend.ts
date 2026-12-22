import { API_KEY_PROVIDERS, nativeSandboxId, prefixSandboxId, type ApiKeyBackend } from "@kael/shared/sandbox-backends";
import { connectSandbox } from "@opencoredev/sandbox-sdk";
import type { CreateInput, Provider } from "@opencoredev/sandbox-sdk/provider";
import { Effect } from "effect";

import { apiKeyAccounts, apiKeyCall } from "./api-keys";
import type { PortAccess, SandboxBackend } from "./backend";
import { SandboxError, SandboxFileTooLarge, SandboxProviderFailure, SandboxRefused, SandboxRuntimeNotStartedError } from "./errors";
import type { SandboxHandle, SandboxStatus } from "./handle";
import { SANDBOX_HOME } from "./repo-path";
import { bashProvider, sdkCall } from "./sdk-attach";
import { bashCommand } from "./shell";

const FILE_LIMIT_BYTES = 5 * 1024 * 1024;
const PREPARE_TIMEOUT_MS = 60_000;
const KAEL_LABEL_PREFIX = "multibox-";

const PREPARE_HOME = `if [ ! -w ${SANDBOX_HOME} ]; then
  if [ "$(id -u)" = 0 ]; then mkdir -p ${SANDBOX_HOME}; else sudo -n install -d -o "$(id -u)" -g "$(id -g)" -m 755 ${SANDBOX_HOME}; fi
fi`;

export interface MachineState {
  readonly running: boolean;
  readonly rawState: string | undefined;
}

export interface SdkBackendOptions<P extends Provider> {
  readonly backend: ApiKeyBackend;
  readonly provider: (apiKey: string) => P;
  readonly look: (provider: P, id: string) => Promise<MachineState>;
  readonly touch: (provider: P, id: string) => Promise<unknown>;
  readonly wake?: (provider: P, id: string) => Promise<void>;
  readonly touchOnStart?: boolean;
  readonly create?: (provider: P, input: CreateInput) => Promise<{ readonly id: string }>;
  readonly limits?: Pick<CreateInput, "idleTimeoutMs" | "timeoutMs">;
  readonly homeIsMissing?: boolean;
  readonly maxCommandMs?: number;
  readonly deleteSnapshot?: (provider: P, id: string) => Promise<unknown>;
  readonly portAccess?: (provider: P, id: string, port: number) => Promise<PortAccess>;
}

export const kaelLabels = (labels: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(labels).filter(([key]) => key.startsWith(KAEL_LABEL_PREFIX)));

function machineProvider(base: Provider, maxCommandMs: number | undefined): Provider {
  const provider = bashProvider(base);
  const exec = provider.exec.bind(provider);
  const startProcess = provider.startProcess?.bind(provider);
  provider.exec = (id, input) => exec(id, {
    ...input,
    env: { HOME: SANDBOX_HOME, ...input.env },
    timeoutMs: maxCommandMs === undefined ? input.timeoutMs : Math.min(input.timeoutMs, maxCommandMs),
  });
  if (startProcess) provider.startProcess = (id, input) => startProcess(id, { ...input, env: { HOME: SANDBOX_HOME, ...input.env } });
  return provider;
}

export function sdkBackend<P extends Provider>(options: SdkBackendOptions<P>): SandboxBackend {
  const { backend, limits, look, portAccess, deleteSnapshot } = options;
  const { label } = API_KEY_PROVIDERS[backend];
  const accounts = apiKeyAccounts(backend, (apiKey) => {
    const provider = options.provider(apiKey);
    return { provider, machine: machineProvider(provider, options.maxCommandMs) };
  });
  type Account = Effect.Success<typeof accounts.account>;

  const call = apiKeyCall(backend);
  const native = (sandboxId: string) => nativeSandboxId(backend, sandboxId);

  const handle = Effect.fnUntraced(function* ({ provider, machine }: Account, sandboxId: string) {
    const sdk = yield* sdkCall(sandboxId, () => connectSandbox(machine, native(sandboxId), { recoverSecrets: false }));
    return {
      id: sandboxId,
      name: undefined,
      labels: kaelLabels(sdk.labels),
      keepAlive: call(sandboxId, () => options.touch(provider, native(sandboxId))).pipe(Effect.asVoid),
      sdk,
    } satisfies SandboxHandle;
  });

  const running = Effect.fnUntraced(function* (account: Account, sandboxId: string) {
    const state = yield* call(sandboxId, () => look(account.provider, native(sandboxId)));
    if (!state.running) {
      return yield* new SandboxError({ sandboxId, reason: new SandboxRuntimeNotStartedError(state.rawState) });
    }
    return yield* handle(account, sandboxId);
  });

  const prepareHome = Effect.fnUntraced(function* (account: Account, sandboxId: string) {
    const prepared = yield* call(sandboxId, () => account.provider.exec(native(sandboxId), {
      command: bashCommand(PREPARE_HOME),
      cwd: "/",
      env: {},
      timeoutMs: PREPARE_TIMEOUT_MS,
      onChunk: () => undefined,
    }));
    if (prepared.exitCode !== 0) {
      return yield* new SandboxError({
        sandboxId,
        reason: new SandboxProviderFailure({ message: `Could not prepare ${SANDBOX_HOME} on the ${label} machine.` }),
      });
    }
  });

  const started = Effect.fnUntraced(function* (account: Account, sandboxId: string) {
    const sandbox = yield* handle(account, sandboxId);
    if (options.touchOnStart) yield* sandbox.keepAlive;
    return sandbox;
  });

  return {
    label,
    create: ({ labels = {}, snapshot }) => Effect.gen(function* () {
      const account = yield* accounts.account;
      if (snapshot && !deleteSnapshot) {
        return yield* new SandboxError({ reason: new SandboxRefused({ message: `${label} sandboxes can't start from a snapshot.` }) });
      }
      const input: CreateInput = { ...limits, labels, ...(snapshot ? { from: native(snapshot) } : {}) };
      const info = yield* call(undefined, () => options.create ? options.create(account.provider, input) : account.provider.create(input));
      const sandboxId = prefixSandboxId(backend, info.id);
      return yield* (options.homeIsMissing ? prepareHome(account, sandboxId) : Effect.void).pipe(
        Effect.andThen(started(account, sandboxId)),
        Effect.onError(() => call(sandboxId, () => account.provider.destroy(info.id)).pipe(Effect.ignore)),
      );
    }),
    start: (sandboxId) => Effect.gen(function* () {
      const account = yield* accounts.account;
      const { wake } = options;
      if (wake) yield* call(sandboxId, () => wake(account.provider, native(sandboxId)));
      return yield* started(account, sandboxId);
    }),
    status: (sandboxId) => Effect.flatMap(accounts.account, ({ provider }) => call(sandboxId, () => look(provider, native(sandboxId)))).pipe(
      Effect.map((state): SandboxStatus => ({ status: state.running ? "started" : "stopped", rawState: state.rawState })),
      Effect.catchReason("SandboxError", "SandboxNotFound", () => Effect.succeed<SandboxStatus>({ status: "unknown", rawState: "deleted" })),
    ),
    inspect: (sandboxId) => Effect.flatMap(accounts.account, (account) => running(account, sandboxId)),
    delete: (sandboxId) => Effect.flatMap(accounts.account, ({ provider }) => call(sandboxId, () => provider.destroy(native(sandboxId)))),
    readFile: (sandboxId, path) => Effect.gen(function* () {
      const { sdk } = yield* running(yield* accounts.account, sandboxId);
      const info = yield* call(sandboxId, () => sdk.files.stat(path));
      if (info.size > FILE_LIMIT_BYTES) {
        return yield* new SandboxError({ sandboxId, reason: new SandboxFileTooLarge({ message: "This file is over 5 MB." }) });
      }
      return yield* call(sandboxId, () => sdk.files.read(path, { as: "bytes" }));
    }),
    ...(deleteSnapshot ? {
      snapshot: (sandboxId: string) => Effect.gen(function* () {
        const account = yield* accounts.account;
        const { sdk } = yield* handle(account, sandboxId);
        const { snapshot } = sdk;
        if (!snapshot) return yield* new SandboxError({ sandboxId, reason: new SandboxRefused({ message: `${label} sandboxes can't save snapshots.` }) });
        const saved = yield* call(sandboxId, () => snapshot());
        return prefixSandboxId(backend, saved.id);
      }),
      deleteSnapshot: (ref: string) => Effect.flatMap(accounts.account, ({ provider }) =>
        call(undefined, () => deleteSnapshot(provider, native(ref)))).pipe(
        Effect.catchReason("SandboxError", "SandboxNotFound", () => Effect.void),
        Effect.asVoid,
      ),
    } : {}),
    ...(portAccess ? {
      relays: ["terminal"] as const,
      portAccess: (sandboxId: string, port: number) => Effect.flatMap(accounts.account, ({ provider }) =>
        call(sandboxId, () => portAccess(provider, native(sandboxId), port))),
    } : {}),
  };
}
