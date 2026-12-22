import {
  SandboxError,
  SandboxRefused,
  Sandboxes,
  sandboxSession,
  type SandboxHandle,
  type SdkSandboxHandle,
} from "@kael/agent/sandbox";
import { getFunctionName } from "convex/server";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientError, type HttpClientRequest, HttpClientResponse } from "effect/http";
import { vi } from "vite-plus/test";

import type { ActionCtx } from "../_generated/server";
import { ActionContext } from "./action";
import { BoatOAuth, BoatOAuthError } from "./boatOAuth";
import { ConvexAuth } from "./functions";

type Reference = Parameters<typeof getFunctionName>[0];
type Handler = (name: string, args: Record<string, unknown>) => unknown;

export function fakeActionCtx(handle: Handler = () => null, subject: string | null = "author-1") {
  const call = (reference: Reference, args: Record<string, unknown> = {}) =>
    Promise.resolve().then(() => handle(getFunctionName(reference), args));
  return {
    auth: { getUserIdentity: async () => (subject ? { subject } : null) },
    runQuery: vi.fn(call),
    runMutation: vi.fn(call),
    runAction: vi.fn(call),
    scheduler: { runAfter: vi.fn(async () => null) },
  };
}

export const actionContext = (ctx: ReturnType<typeof fakeActionCtx>) => Layer.mergeAll(
  Layer.succeed(ActionContext, { ctx: ctx as unknown as ActionCtx }),
  Layer.succeed(ConvexAuth, { auth: ctx.auth as unknown as ConvexAuth["Service"]["auth"] }),
);

export const mutationNames = (ctx: ReturnType<typeof fakeActionCtx>) =>
  ctx.runMutation.mock.calls.map(([reference]) => getFunctionName(reference));

export function fakeHttpClient(
  respond: (url: URL, request: HttpClientRequest.HttpClientRequest) => Response | Promise<Response>,
) {
  return Layer.succeed(HttpClient.HttpClient, HttpClient.make((request, url) =>
    Effect.tryPromise({
      try: async () => HttpClientResponse.fromWeb(request, await respond(url, request)),
      catch: (cause) => new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request, cause }) }),
    })));
}

const notFaked = (operation: string) =>
  Effect.fail(new SandboxError({ reason: new SandboxRefused({ message: `${operation} is not faked.` }) }));

export function fakeHandle(options: {
  id?: string;
  name?: string;
  labels?: Record<string, string>;
  sdk?: Partial<SdkSandboxHandle>;
} = {}): SandboxHandle {
  return {
    id: options.id ?? "sandbox-1",
    name: options.name,
    labels: options.labels ?? {},
    keepAlive: Effect.void,
    sdk: (options.sdk ?? {}) as SdkSandboxHandle,
  };
}

export function fakeSandboxes(options: {
  handle?: SandboxHandle;
  sdk?: Partial<SdkSandboxHandle>;
  overrides?: Partial<Sandboxes["Service"]>;
} = {}) {
  const handle = options.handle ?? (options.sdk ? fakeHandle({ sdk: options.sdk }) : fakeHandle());
  const connect = vi.fn((_sandboxId: string) => Effect.succeed(handle));
  const start = vi.fn((_sandboxId: string) => Effect.succeed(handle));
  const service: Sandboxes["Service"] = {
    create: () => notFaked("create"),
    start,
    status: () => notFaked("status"),
    inspect: () => notFaked("inspect"),
    delete: () => notFaked("delete"),
    fork: () => notFaked("fork"),
    connect,
    session: ({ sandboxId, workDir }) => Effect.map(service.connect(sandboxId), (sandbox) => sandboxSession(sandbox, workDir)),
    supports: () => Effect.succeed(true),
    previewRoute: () => Effect.succeed("hosted" as const),
    snapshot: () => notFaked("snapshot"),
    deleteSnapshot: () => notFaked("deleteSnapshot"),
    streamUrl: () => notFaked("streamUrl"),
    hostPort: () => notFaked("hostPort"),
    portAccess: () => notFaked("portAccess"),
    readFile: () => notFaked("readFile"),
    ...options.overrides,
  };
  return { layer: Layer.succeed(Sandboxes, Sandboxes.of(service)), connect, start };
}

const boatNotFaked = (operation: string) => Effect.fail(new BoatOAuthError({ message: `${operation} is not faked.`, revoked: false }));

export const fakeBoatOAuth = (overrides: Partial<BoatOAuth["Service"]> = {}) =>
  Layer.succeed(BoatOAuth, BoatOAuth.of({
    authorizationUrl: () => boatNotFaked("authorizationUrl"),
    exchangeCode: () => boatNotFaked("exchangeCode"),
    refresh: () => boatNotFaked("refresh"),
    revoke: () => boatNotFaked("revoke"),
    profile: () => boatNotFaked("profile"),
    ...overrides,
  }));
