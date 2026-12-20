import { SANDBOX_BACKEND_LABELS, type ApiKeyBackend } from "@multibox/shared/sandbox-backends";
import { SandboxError as SdkError } from "@opencoredev/sandbox-sdk";
import { Context, Effect, Option } from "effect";

import { SandboxError, SandboxFileNotFound, SandboxRefused } from "./errors";
import { sdkReason } from "./sdk-attach";

export type ApiKeySource = Effect.Effect<Option.Option<string>, SandboxError>;
export type ApiKeySources = (backend: ApiKeyBackend) => ApiKeySource;

export const SandboxApiKeys = Context.Reference<Option.Option<ApiKeySources>>(
  "@multibox/agent/sandbox/SandboxApiKeys",
  { defaultValue: Option.none },
);

export const withSandboxApiKeys = (sources: ApiKeySources) =>
  Effect.provideService(SandboxApiKeys, Option.some(sources));

export interface ApiKeyAccounts<Account> {
  readonly connected: Effect.Effect<boolean, SandboxError>;
  readonly account: Effect.Effect<Account, SandboxError>;
}

export const notConnected = (backend: ApiKeyBackend) => new SandboxError({
  reason: new SandboxRefused({ message: `Add your ${SANDBOX_BACKEND_LABELS[backend]} API key in Settings to use ${SANDBOX_BACKEND_LABELS[backend]} sandboxes.` }),
});

export function apiKeyAccounts<Account>(backend: ApiKeyBackend, make: (apiKey: string) => Account): ApiKeyAccounts<Account> {
  const accounts = new WeakMap<ApiKeySources, Option.Option<Account>>();

  const current = Effect.gen(function* () {
    const sources = yield* SandboxApiKeys;
    if (Option.isNone(sources)) return Option.none<Account>();
    const known = accounts.get(sources.value);
    if (known) return known;
    const account = Option.map(yield* sources.value(backend), make);
    accounts.set(sources.value, account);
    return account;
  });

  return {
    connected: Effect.map(current, Option.isSome),
    account: Effect.flatMap(current, Option.match({
      onNone: () => Effect.fail(notConnected(backend)),
      onSome: Effect.succeed,
    })),
  };
}

const PAYMENT_REQUIRED: Record<ApiKeyBackend, string> = {
  sail: "Sail won't start a machine until your Sail account's billing is sorted. Check it in Sail, then try again.",
  boxcompute: "Your BoxCompute credit has run out. Add credit in BoxCompute, then try again.",
  bruny: "Bruny needs a payment card on your account before it starts machines. Add one in Bruny, then try again.",
};

export function apiKeyBackendError(backend: ApiKeyBackend, sandboxId: string | undefined, cause: unknown) {
  if (cause instanceof SdkError && cause.code === "auth") {
    return new SandboxError({
      sandboxId,
      reason: new SandboxRefused({ message: `${SANDBOX_BACKEND_LABELS[backend]} rejected your API key. Update it in Settings.` }),
    });
  }
  if (cause instanceof SdkError && cause.code === "quota" && /HTTP 402\b/.test(cause.message)) {
    return new SandboxError({ sandboxId, reason: new SandboxRefused({ message: PAYMENT_REQUIRED[backend] }) });
  }
  if (cause instanceof SdkError && cause.code === "file_not_found") {
    return new SandboxError({ sandboxId, reason: new SandboxFileNotFound({ message: "There is no file at this path." }) });
  }
  return new SandboxError({ sandboxId, reason: sdkReason(cause) });
}

export const apiKeyCall = (backend: ApiKeyBackend) => <A>(sandboxId: string | undefined, operation: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: async () => await operation(), catch: (cause) => apiKeyBackendError(backend, sandboxId, cause) });
