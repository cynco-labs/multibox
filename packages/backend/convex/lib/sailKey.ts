import { Effect, Option, Schema } from "effect";

import { internal } from "../_generated/api";
import { type ActionContext, runQuery } from "./action";
import { ClientError, type ConvexFailure } from "./errors";

const IV_BYTES = 12;

const missingSecret = new ClientError({
  code: "SAIL_KEY_SECRET_MISSING",
  message: "Sail keys are unavailable: set MULTIBOX_ENV_SECRET on the Convex deployment.",
});
const unreadable = new ClientError({
  code: "SAIL_KEY_UNREADABLE",
  message: "Could not read your saved Sail API key. Add it again in Settings.",
});

const sealingKey = Effect.gen(function* () {
  const secret = process.env.MULTIBOX_ENV_SECRET;
  if (!secret) return yield* missingSecret;
  return yield* Effect.promise(async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`multibox-sail-api-key:${secret}`));
    return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
  });
});

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

export const sealSailKey = (apiKey: string, authorId: string) => Effect.flatMap(sealingKey, (key) => Effect.promise(async () => {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(authorId) }, key, new TextEncoder().encode(apiKey));
  return `${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`;
}));

export const openSailKey = (sealed: string, authorId: string) => Effect.flatMap(sealingKey, (key) => Effect.tryPromise({
  try: async () => {
    const [iv = "", data = ""] = sealed.split(".");
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv), additionalData: new TextEncoder().encode(authorId) }, key, fromBase64(data));
    return new TextDecoder().decode(plain);
  },
  catch: () => unreadable,
}));

export const sailKeyFor = Effect.fn("SailKey.forAuthor")(function* (
  authorId: string,
): Effect.fn.Return<Option.Option<string>, ClientError | ConvexFailure, ActionContext> {
  const sealed = yield* runQuery(internal.sailAccounts.sealedKeyInternal, { authorId });
  if (sealed === null) return Option.none();
  return Option.some(yield* openSailKey(sealed, authorId));
}, (effect, authorId) => Effect.annotateLogs(effect, { authorId }));

const SAIL_WHOAMI = "https://sailbox-api.sailresearch.com/v1/whoami";
const decodeIdentity = Schema.decodeUnknownOption(Schema.Struct({ org_id: Schema.String }));

export type SailIdentity =
  | { readonly ok: true; readonly orgId: string }
  | { readonly ok: false; readonly rejected: boolean };

export const sailIdentity = (apiKey: string) => Effect.promise(async (): Promise<SailIdentity> => {
  try {
    const response = await fetch(SAIL_WHOAMI, {
      headers: { authorization: `Bearer ${apiKey}`, "user-agent": "Multibox" },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 || response.status === 403) return { ok: false, rejected: true };
    if (!response.ok) return { ok: false, rejected: false };
    const identity = decodeIdentity(await response.json());
    return Option.match(identity, {
      onNone: () => ({ ok: false, rejected: false }),
      onSome: ({ org_id }) => ({ ok: true, orgId: org_id }),
    });
  } catch {
    return { ok: false, rejected: false };
  }
});
