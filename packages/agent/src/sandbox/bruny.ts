import { nativeSandboxId, prefixSandboxId } from "@multibox/shared/sandbox-backends";
import { connectSandbox, SandboxError as SdkError } from "@opencoredev/sandbox-sdk";
import { e2b, type E2BProvider } from "@opencoredev/sandbox-sdk/e2b";
import { Clock, Context, Effect, Layer, Schema } from "effect";

import { LenientOptional } from "../internal/schema";
import { apiKeyAccounts, apiKeyCall, type ApiKeyAccounts } from "./api-keys";
import type { SandboxBackend } from "./backend";
import { SandboxError, SandboxFileTooLarge, SandboxRefused, SandboxRuntimeNotStartedError } from "./errors";
import type { SandboxHandle, SandboxStatus } from "./handle";
import { bashProvider, sdkCall } from "./sdk-attach";

export const BRUNY_API = "https://app.bruny.dev/e2b-api";
export const BRUNY_DOMAIN = "bruny.link";
export const BRUNY_TEMPLATE = "medium-8g";
export const BRUNY_ACTIVE_SECONDS = 15 * 60;
export const BRUNY_PAUSE_MARGIN_MS = 6 * 60_000;

const FILE_LIMIT_BYTES = 5 * 1024 * 1024;
const LIST_PAGE = 100;
const MULTIBOX_LABEL_PREFIX = "multibox-";
const REQUEST_TIMEOUT_MS = 90_000;

const BrunySandbox = Schema.Struct({
  sandboxID: Schema.String,
  state: LenientOptional(Schema.String),
  metadata: LenientOptional(Schema.Record(Schema.String, Schema.String)),
  endAt: LenientOptional(Schema.String),
});
type BrunySandbox = typeof BrunySandbox.Type;
const decodeSandbox = Schema.decodeUnknownSync(BrunySandbox);
const decodeSandboxes = Schema.decodeUnknownSync(Schema.Array(BrunySandbox));

export interface BrunyAccount {
  readonly provider: E2BProvider;
}

export const brunyProvider = (apiKey: string) => e2b({
  apiKey,
  apiUrl: BRUNY_API,
  domain: BRUNY_DOMAIN,
  template: BRUNY_TEMPLATE,
  requestTimeoutMs: REQUEST_TIMEOUT_MS,
});

const brunyCall = apiKeyCall("bruny");
const native = (sandboxId: string) => nativeSandboxId("bruny", sandboxId);

const multiboxLabels = (metadata: Readonly<Record<string, string>> | undefined) =>
  Object.fromEntries(Object.entries(metadata ?? {}).filter(([key]) => key.startsWith(MULTIBOX_LABEL_PREFIX)));

const detail = (provider: E2BProvider, sandboxId: string) => brunyCall(sandboxId, async () =>
  decodeSandbox(await provider.api.request("GET", "/sandboxes/{sandboxId}", { params: { sandboxId: native(sandboxId) } })));

const extend = (provider: E2BProvider, sandboxId: string) => brunyCall(sandboxId, () =>
  provider.api.request("POST", "/sandboxes/{sandboxId}/timeout", {
    params: { sandboxId: native(sandboxId) },
    body: { timeout: BRUNY_ACTIVE_SECONDS },
  })).pipe(Effect.asVoid);

export class BrunyApi extends Context.Service<BrunyApi, ApiKeyAccounts<BrunyAccount>>()("@multibox/agent/sandbox/BrunyApi") {
  static readonly make = () => BrunyApi.of(apiKeyAccounts("bruny", (apiKey): BrunyAccount => ({ provider: brunyProvider(apiKey) })));

  static readonly layer = Layer.sync(BrunyApi, () => BrunyApi.make());
}

export function brunyBackend(api: BrunyApi["Service"]): SandboxBackend {
  const handle = Effect.fnUntraced(function* (account: BrunyAccount, sandboxId: string, labels: Readonly<Record<string, string>>) {
    const box = yield* sdkCall(sandboxId, () => connectSandbox(bashProvider(account.provider), native(sandboxId), { recoverSecrets: false }));
    return {
      id: sandboxId,
      name: undefined,
      labels,
      keepAlive: extend(account.provider, sandboxId),
      sdk: box,
    } satisfies SandboxHandle;
  });

  const awake = Effect.fnUntraced(function* (account: BrunyAccount, sandboxId: string) {
    const box = yield* detail(account.provider, sandboxId);
    if (box.state !== "running") {
      return yield* new SandboxError({ sandboxId, reason: new SandboxRuntimeNotStartedError(box.state) });
    }
    return box;
  });

  const started = Effect.fnUntraced(function* (account: BrunyAccount, sandboxId: string, labels: Readonly<Record<string, string>>) {
    const sandbox = yield* handle(account, sandboxId, labels);
    yield* extend(account.provider, sandboxId);
    return sandbox;
  });

  return {
    label: "Bruny",
    create: (options) => Effect.gen(function* () {
      const account = yield* api.account;
      if (options.snapshot) {
        return yield* new SandboxError({ reason: new SandboxRefused({ message: "Bruny sandboxes can't start from a snapshot." }) });
      }
      const info = yield* brunyCall(undefined, () => account.provider.create({ labels: options.labels ?? {} }));
      const sandboxId = prefixSandboxId("bruny", info.id);
      return yield* started(account, sandboxId, multiboxLabels(info.labels)).pipe(
        Effect.onError(() => brunyCall(sandboxId, () => account.provider.destroy(info.id)).pipe(Effect.ignore)),
      );
    }),
    start: (sandboxId) => Effect.gen(function* () {
      const account = yield* api.account;
      const box = yield* detail(account.provider, sandboxId);
      return yield* started(account, sandboxId, multiboxLabels(box.metadata));
    }),
    status: (sandboxId) => Effect.gen(function* () {
      const account = yield* api.account;
      return yield* detail(account.provider, sandboxId).pipe(
        Effect.map((box): SandboxStatus => ({ status: box.state === "running" ? "started" : "stopped", rawState: box.state })),
        Effect.catchReason("SandboxError", "SandboxNotFound", () => Effect.succeed<SandboxStatus>({ status: "unknown", rawState: "deleted" })),
      );
    }),
    inspect: (sandboxId) => Effect.gen(function* () {
      const account = yield* api.account;
      const box = yield* awake(account, sandboxId);
      return yield* handle(account, sandboxId, multiboxLabels(box.metadata));
    }),
    delete: (sandboxId) => Effect.flatMap(api.account, (account) => brunyCall(sandboxId, () => account.provider.destroy(native(sandboxId)))),
    readFile: (sandboxId, path) => Effect.gen(function* () {
      const account = yield* api.account;
      const box = yield* awake(account, sandboxId);
      const sandbox = yield* handle(account, sandboxId, multiboxLabels(box.metadata));
      const info = yield* brunyCall(sandboxId, () => sandbox.sdk.files.stat(path));
      if (info.size > FILE_LIMIT_BYTES) {
        return yield* new SandboxError({ sandboxId, reason: new SandboxFileTooLarge({ message: "This file is over 5 MB." }) });
      }
      return yield* brunyCall(sandboxId, () => sandbox.sdk.files.read(path, { as: "bytes" }));
    }),
  };
}

const idleSince = (box: BrunySandbox, now: number) => {
  const endAt = box.endAt ? Date.parse(box.endAt) : Number.NaN;
  return Number.isFinite(endAt) && endAt - now < BRUNY_PAUSE_MARGIN_MS;
};

async function runningMultiboxSandboxes(provider: E2BProvider) {
  const boxes: BrunySandbox[] = [];
  let nextToken: string | undefined;
  do {
    const response = await provider.api.fetch("GET", "/v2/sandboxes", {
      query: { state: "running", limit: LIST_PAGE, nextToken },
    });
    boxes.push(...decodeSandboxes(await response.json()));
    nextToken = response.headers.get("x-next-token") ?? undefined;
  } while (nextToken);
  return boxes.filter((box) => box.state !== "paused" && Object.keys(multiboxLabels(box.metadata)).length > 0);
}

export const pauseIdleBrunySandboxes = Effect.fn("Bruny.pauseIdleSandboxes")(function* (apiKey: string) {
  const provider = brunyProvider(apiKey);
  const now = yield* Clock.currentTimeMillis;
  const idle = (yield* brunyCall(undefined, () => runningMultiboxSandboxes(provider))).filter((box) => idleSince(box, now));
  yield* Effect.forEach(idle, (box) => brunyCall(prefixSandboxId("bruny", box.sandboxID), async () => {
    try {
      await provider.api.request("POST", "/sandboxes/{sandboxId}/pause", { params: { sandboxId: box.sandboxID }, body: {} });
    } catch (error) {
      if (!(error instanceof SdkError && /\(HTTP 409\b/.test(error.message))) throw error;
    }
  }).pipe(Effect.catch((error) => Effect.logWarning("Could not pause an idle Bruny sandbox", error))), { concurrency: 4, discard: true });
  return idle.length;
});
