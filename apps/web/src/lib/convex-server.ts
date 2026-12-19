import "@tanstack/react-start/server-only";

import { fetchAction, fetchMutation, fetchQuery } from "convex/nextjs";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";
import type { HttpServerRequest } from "effect/http";

import { signServerToken } from "#/lib/server-token";
import { optionalEnv, type WorkOSError } from "#/lib/workos-client";
import { type Unauthorized, WorkOSSession } from "#/lib/workos-session";

export class ConvexCallError extends Schema.TaggedError<ConvexCallError>()("ConvexCallError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  static fromCause(cause: unknown) {
    return new ConvexCallError({ message: cause instanceof Error ? cause.message : String(cause), cause });
  }
}

type ConvexCall<Kind extends "query" | "mutation" | "action"> = <Ref extends FunctionReference<Kind>>(
  ref: Ref,
  args: FunctionArgs<Ref>,
) => Effect.Effect<FunctionReturnType<Ref>, ConvexCallError | Unauthorized | WorkOSError, HttpServerRequest.HttpServerRequest>;

export class ConvexServer extends Context.Service<ConvexServer, {
  readonly query: ConvexCall<"query">;
  readonly mutation: ConvexCall<"mutation">;
  readonly actingMutation: ConvexCall<"mutation">;
  readonly action: ConvexCall<"action">;
  readonly actingAction: ConvexCall<"action">;
}>()("@multibox/web/lib/convex-server/ConvexServer") {
  static readonly layer = Layer.effect(ConvexServer, Effect.gen(function* () {
    const session = yield* WorkOSSession;
    const configuredUrl = yield* optionalEnv("VITE_CONVEX_URL");
    const url = Option.match(configuredUrl, {
      onNone: () => Effect.fail(new ConvexCallError({ message: "Missing VITE_CONVEX_URL in your web environment" })),
      onSome: Effect.succeed,
    });

    const actingToken = Effect.gen(function* () {
      const auth = yield* session.requireAuth;
      return yield* signServerToken(auth.user.id, auth.organizationId);
    });

    const call = <A>(
      name: string,
      run: (options: { token: string; url: string }) => Promise<A>,
      accessToken: typeof session.accessToken = session.accessToken,
    ) =>
      Effect.gen(function* () {
        const token = Redacted.value(yield* accessToken);
        const options = { token, url: yield* url };
        return yield* Effect.tryPromise({ try: () => run(options), catch: (cause) => ConvexCallError.fromCause(cause) });
      }).pipe(Effect.withSpan(`ConvexServer.${name}`));

    return ConvexServer.of({
      query: (ref, args) => call("query", (options) => fetchQuery(ref, args, options)),
      mutation: (ref, args) => call("mutation", (options) => fetchMutation(ref, args, options)),
      actingMutation: (ref, args) => call("actingMutation", (options) => fetchMutation(ref, args, options), actingToken),
      action: (ref, args) => call("action", (options) => fetchAction(ref, args, options)),
      actingAction: (ref, args) => call("actingAction", (options) => fetchAction(ref, args, options), actingToken),
    });
  }));
}
