import { API_KEY_PROVIDERS, type ApiKeyBackend } from "@kael/shared/sandbox-backends";
import { Effect, Option, Schema } from "effect";

import { internal } from "../_generated/api";
import { type ActionContext, runQuery } from "./action";
import { ClientError, type ConvexFailure } from "./errors";

const IV_BYTES = 12;
const VERIFY_TIMEOUT_MS = 15_000;

const missingSecret = (backend: ApiKeyBackend) => new ClientError({
  code: "SANDBOX_KEY_SECRET_MISSING",
  message: `${API_KEY_PROVIDERS[backend].label} keys are unavailable: set MULTIBOX_ENV_SECRET on the Convex deployment.`,
});
const unreadable = (backend: ApiKeyBackend) => new ClientError({
  code: "SANDBOX_KEY_UNREADABLE",
  message: `Could not read your saved ${API_KEY_PROVIDERS[backend].label} API key. Add it again in Settings.`,
});

const sealingKey = (backend: ApiKeyBackend) => Effect.gen(function* () {
  const secret = process.env.MULTIBOX_ENV_SECRET;
  if (!secret) return yield* missingSecret(backend);
  return yield* Effect.promise(async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`multibox-${backend}-api-key:${secret}`));
    return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
  });
});

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

export const sealApiKey = (backend: ApiKeyBackend, apiKey: string, authorId: string) =>
  Effect.flatMap(sealingKey(backend), (key) => Effect.promise(async () => {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(authorId) }, key, new TextEncoder().encode(apiKey));
    return `${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`;
  }));

export const openApiKey = (backend: ApiKeyBackend, sealed: string, authorId: string) =>
  Effect.flatMap(sealingKey(backend), (key) => Effect.tryPromise({
    try: async () => {
      const [iv = "", data = ""] = sealed.split(".");
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv), additionalData: new TextEncoder().encode(authorId) }, key, fromBase64(data));
      return new TextDecoder().decode(plain);
    },
    catch: () => unreadable(backend),
  }));

export const apiKeyFor = Effect.fn("SandboxKeys.forAuthor")(function* (
  authorId: string,
  backend: ApiKeyBackend,
): Effect.fn.Return<Option.Option<string>, ClientError | ConvexFailure, ActionContext> {
  const sealed = yield* runQuery(internal.sandboxKeys.sealedKeyInternal, { authorId, backend });
  if (sealed === null) return Option.none();
  return Option.some(yield* openApiKey(backend, sealed, authorId));
}, (effect, authorId, backend) => Effect.annotateLogs(effect, { authorId, backend }));

const KEY_BODY = /^[A-Za-z0-9_.-]{8,500}$/;

export const looksLikeApiKey = (backend: ApiKeyBackend, apiKey: string) =>
  KEY_BODY.test(apiKey) && apiKey.startsWith(API_KEY_PROVIDERS[backend].keyPrefix ?? "");

export type KeyIdentity =
  | { readonly ok: true; readonly account: string }
  | { readonly ok: false; readonly rejected: boolean; readonly message?: string };

const SailWhoami = Schema.Struct({ org_id: Schema.String });
const BoxComputeMe = Schema.Struct({
  account: Schema.Struct({ email: Schema.NullOr(Schema.String), name: Schema.NullOr(Schema.String) }),
  apiKey: Schema.Struct({ scopes: Schema.Array(Schema.String) }),
});
const DaytonaKey = Schema.Struct({ name: Schema.String, permissions: Schema.Array(Schema.String) });
const DAYTONA_PERMISSIONS = ["write:sandboxes", "delete:sandboxes", "write:snapshots", "delete:snapshots"];
const BOXCOMPUTE_SCOPES = ["sandbox:read", "sandbox:create", "sandbox:execute", "sandbox:delete"];

const verify = async (url: string, headers: Record<string, string>) => {
  const response = await fetch(url, { headers: { "user-agent": "Kael", ...headers }, signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS) });
  if (response.status === 401 || response.status === 403) return { rejected: true as const };
  if (!response.ok) return { rejected: false as const };
  return { body: await response.json() as unknown };
};

const identify: Record<ApiKeyBackend, (apiKey: string) => Promise<KeyIdentity>> = {
  sail: async (apiKey) => {
    const result = await verify("https://sailbox-api.sailresearch.com/v1/whoami", { authorization: `Bearer ${apiKey}` });
    if (!("body" in result)) return { ok: false, rejected: result.rejected };
    return Option.match(Schema.decodeUnknownOption(SailWhoami)(result.body), {
      onNone: () => ({ ok: false, rejected: false }),
      onSome: ({ org_id }) => ({ ok: true, account: org_id }),
    });
  },
  boxcompute: async (apiKey) => {
    const result = await verify("https://api.boxcompute.ai/api/v2/me", { authorization: `Bearer ${apiKey}` });
    if (!("body" in result)) return { ok: false, rejected: result.rejected };
    return Option.match(Schema.decodeUnknownOption(BoxComputeMe)(result.body), {
      onNone: () => ({ ok: false, rejected: false }),
      onSome: ({ account, apiKey: key }) => {
        const missing = BOXCOMPUTE_SCOPES.filter((scope) => !key.scopes.includes(scope));
        if (missing.length > 0) {
          return { ok: false, rejected: true, message: `This BoxCompute key is missing ${missing.join(", ")}. Create a key with sandbox access and try again.` };
        }
        return { ok: true, account: account.email ?? account.name ?? "" };
      },
    });
  },
  bruny: async (apiKey) => {
    const result = await verify("https://app.bruny.dev/e2b-api/v2/sandboxes?limit=1", { "x-api-key": apiKey });
    return "body" in result ? { ok: true, account: "" } : { ok: false, rejected: result.rejected };
  },
  e2b: async (apiKey) => {
    const result = await verify("https://api.e2b.app/v2/sandboxes?limit=1", { "x-api-key": apiKey });
    return "body" in result ? { ok: true, account: "" } : { ok: false, rejected: result.rejected };
  },
  daytona: async (apiKey) => {
    const result = await verify("https://app.daytona.io/api/api-keys/current", { authorization: `Bearer ${apiKey}` });
    if (!("body" in result)) return { ok: false, rejected: result.rejected };
    return Option.match(Schema.decodeUnknownOption(DaytonaKey)(result.body), {
      onNone: () => ({ ok: false, rejected: false }),
      onSome: ({ name, permissions }) => {
        const missing = DAYTONA_PERMISSIONS.filter((permission) => !permissions.includes(permission));
        if (missing.length > 0) {
          return { ok: false, rejected: true, message: `This Daytona key is missing ${missing.join(", ")}. Create a key with those permissions and try again.` };
        }
        return { ok: true, account: name };
      },
    });
  },
  freestyle: async (apiKey) => {
    const result = await verify("https://api.freestyle.sh/v5/vms?limit=1", { authorization: `Bearer ${apiKey}` });
    return "body" in result ? { ok: true, account: "" } : { ok: false, rejected: result.rejected };
  },
};

export const keyIdentity = (backend: ApiKeyBackend, apiKey: string) => Effect.promise(async (): Promise<KeyIdentity> => {
  try {
    return await identify[backend](apiKey);
  } catch {
    return { ok: false, rejected: false };
  }
});
