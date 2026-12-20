import "@tanstack/react-start/server-only";

import {
  type BoatAccessToken,
  SandboxError,
  SandboxProviderFailure,
  withBoatCredentials,
  withSandboxApiKeys,
} from "@multibox/agent/sandbox";
import type { ApiKeyBackend } from "@multibox/shared/sandbox-backends";
import { api } from "@multibox/backend/convex/_generated/api";
import { Effect, Option } from "effect";

import { ConvexServer } from "#/lib/convex-server";

export type CredentialOrigin = "session" | "agent";

const credentialSource = <T, E>(provider: "boat" | ApiKeyBackend, origin: CredentialOrigin, request: Effect.Effect<T | null, E>) => request.pipe(
  Effect.map(Option.fromNullishOr),
  Effect.tap((value) => Effect.annotateCurrentSpan(`${provider}.connected`, Option.isSome(value))),
  Effect.mapError((error) => new SandboxError({
    reason: new SandboxProviderFailure({ message: error instanceof Error ? error.message : String(error), cause: error }),
  })),
  Effect.withSpan(`SandboxCredentials.${provider}`, { attributes: { [`${provider}.credential_origin`]: origin } }),
);

export const actingWithBoat = <R>(origin: CredentialOrigin, request: Effect.Effect<BoatAccessToken | null, unknown, R>) =>
  <A, E, RE>(effect: Effect.Effect<A, E, RE>) => Effect.flatMap(Effect.context<R>(), (context) =>
    effect.pipe(withBoatCredentials(credentialSource("boat", origin, request.pipe(Effect.provideContext(context))))));

export const actingWithApiKeys = <R>(origin: CredentialOrigin, request: (backend: ApiKeyBackend) => Effect.Effect<string | null, unknown, R>) =>
  <A, E, RE>(effect: Effect.Effect<A, E, RE>) => Effect.flatMap(Effect.context<R>(), (context) =>
    effect.pipe(withSandboxApiKeys((backend) => credentialSource(backend, origin, request(backend).pipe(Effect.provideContext(context))))));

const sessionBoat = actingWithBoat("session", ConvexServer.use((convex) => convex.action(api.boatAccounts.accessToken, {})));
const sessionApiKeys = actingWithApiKeys("session", (backend) =>
  ConvexServer.use((convex) => convex.actingAction(api.sandboxKeys.apiKey, { backend })).pipe(
    Effect.catchTag("Unauthorized", () => Effect.succeed(null)),
  ));

export const withSessionSandboxes = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(sessionBoat, sessionApiKeys);
