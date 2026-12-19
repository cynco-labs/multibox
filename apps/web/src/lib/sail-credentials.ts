import "@tanstack/react-start/server-only";

import { SandboxError, SandboxProviderFailure, withSailCredentials } from "@multibox/agent/sandbox";
import { api } from "@multibox/backend/convex/_generated/api";
import { fetchAction } from "convex/nextjs";
import { Effect, Option, Redacted } from "effect";

import { signServerToken } from "#/lib/server-token";
import { optionalEnv } from "#/lib/workos-client";
import { WorkOSSession } from "#/lib/workos-session";

export type SailKeyOrigin = "session" | "agent";

const sailKeySource = <E>(origin: SailKeyOrigin, request: Effect.Effect<string | null, E>) => request.pipe(
  Effect.map(Option.fromNullishOr),
  Effect.tap((key) => Effect.annotateCurrentSpan("sail.connected", Option.isSome(key))),
  Effect.mapError((error) => new SandboxError({
    reason: new SandboxProviderFailure({ message: error instanceof Error ? error.message : String(error), cause: error }),
  })),
  Effect.withSpan("SailCredentials.key", { attributes: { "sail.key_origin": origin } }),
);

export const actingWithSail = <R>(origin: SailKeyOrigin, request: Effect.Effect<string | null, unknown, R>) =>
  <A, E, RE>(effect: Effect.Effect<A, E, RE>) => Effect.gen(function* () {
    const context = yield* Effect.context<R>();
    return yield* effect.pipe(withSailCredentials(sailKeySource(origin, request.pipe(Effect.provideContext(context)))));
  });

const sessionSailKey = Effect.gen(function* () {
  const auth = yield* WorkOSSession.use((session) => session.requireAuth).pipe(Effect.option);
  if (Option.isNone(auth)) return null;
  const url = yield* optionalEnv("VITE_CONVEX_URL");
  if (Option.isNone(url)) return yield* Effect.fail(new Error("Missing VITE_CONVEX_URL in your web environment"));
  const token = Redacted.value(yield* signServerToken(auth.value.user.id, auth.value.organizationId));
  return yield* Effect.tryPromise(() => fetchAction(api.sailAccounts.apiKey, {}, { token, url: url.value }));
});

export const withSessionSail = actingWithSail("session", sessionSailKey);
