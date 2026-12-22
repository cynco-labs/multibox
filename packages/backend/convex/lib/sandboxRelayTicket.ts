import { Clock, Effect, Option, Schema } from "effect";

import { ClientError } from "./errors";

export const SANDBOX_RELAY_PATH = "/api/sandbox-relay";
export const SANDBOX_DESKTOP_PATH = "/sandbox-desktop";
export const RELAY_TICKET_TTL_MS = 60_000;
export const DESKTOP_VNC_PORT = 5_999;
export const TERMINAL_PORT = 7_681;

export const RelayGrant = Schema.Struct({
  sandboxId: Schema.String,
  ownerId: Schema.String,
  kind: Schema.Literals(["terminal", "desktop"]),
  workDir: Schema.String,
  expiresAt: Schema.Number,
});
export type RelayGrant = typeof RelayGrant.Type;

const decodeGrant = Schema.decodeUnknownOption(Schema.fromJsonString(RelayGrant));

const missingSecret = new ClientError({
  code: "SANDBOX_RELAY_SECRET_MISSING",
  message: "Sandbox links are unavailable: set MULTIBOX_ENV_SECRET on the Convex deployment.",
});
const invalidTicket = new ClientError({
  code: "SANDBOX_RELAY_TICKET_INVALID",
  message: "This sandbox link expired. Reconnect to open it again.",
});

const signingKey = Effect.gen(function* () {
  const secret = process.env.MULTIBOX_ENV_SECRET;
  if (!secret) return yield* missingSecret;
  return yield* Effect.promise(async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`multibox-sandbox-relay:${secret}`));
    return crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  });
});

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

const fromBase64Url = (text: string) => Option.liftThrowable(() =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0)))();

export const issueRelayTicket = Effect.fn("SandboxRelay.issue")(function* (grant: Omit<RelayGrant, "expiresAt">) {
  const key = yield* signingKey;
  const expiresAt = (yield* Clock.currentTimeMillis) + RELAY_TICKET_TTL_MS;
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify({ ...grant, expiresAt } satisfies RelayGrant)));
  const signature = yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
});

export const openRelayTicket = Effect.fn("SandboxRelay.open")(function* (ticket: string) {
  const key = yield* signingKey;
  const [payload = "", signature = "", ...rest] = ticket.split(".");
  const signatureBytes = fromBase64Url(signature);
  const payloadBytes = fromBase64Url(payload);
  if (rest.length > 0 || Option.isNone(signatureBytes) || Option.isNone(payloadBytes)) return yield* invalidTicket;
  const valid = yield* Effect.promise(() =>
    crypto.subtle.verify("HMAC", key, signatureBytes.value, new TextEncoder().encode(payload)));
  if (!valid) return yield* invalidTicket;
  const grant = decodeGrant(new TextDecoder().decode(payloadBytes.value));
  if (Option.isNone(grant) || grant.value.expiresAt <= (yield* Clock.currentTimeMillis)) return yield* invalidTicket;
  return grant.value;
});

export const relayPath = (path: string, ticket: string) => `${path}?ticket=${encodeURIComponent(ticket)}`;
