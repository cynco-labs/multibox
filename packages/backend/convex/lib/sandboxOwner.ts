"use node";

import { SandboxError, SandboxProviderFailure, SandboxRefused, withBoatCredentials, withSailCredentials } from "@multibox/agent/sandbox";
import { Effect } from "effect";

import type { ActionContext } from "./action";
import { freshBoatToken } from "./boatAccount";
import type { BoatOAuth, BoatOAuthError } from "./boatOAuth";
import type { ClientError, ConvexFailure } from "./errors";
import { sailKeyFor } from "./sailKey";

const boatSandboxError = (error: BoatOAuthError | ConvexFailure) => new SandboxError({
  reason: error._tag === "BoatOAuthError" && error.revoked
    ? new SandboxRefused({ message: error.message })
    : new SandboxProviderFailure({ message: error.message, cause: error }),
});

const sailSandboxError = (error: ClientError | ConvexFailure) => new SandboxError({
  reason: error._tag === "ClientError"
    ? new SandboxRefused({ message: error.message ?? error.code })
    : new SandboxProviderFailure({ message: error.message, cause: error }),
});

export const asSandboxOwner = (authorId: string | undefined) => <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    if (authorId === undefined) return yield* effect;
    const context = yield* Effect.context<ActionContext | BoatOAuth>();
    const boat = freshBoatToken(authorId).pipe(Effect.provideContext(context), Effect.mapError(boatSandboxError));
    const sail = sailKeyFor(authorId).pipe(Effect.provideContext(context), Effect.mapError(sailSandboxError));
    return yield* effect.pipe(withBoatCredentials(boat), withSailCredentials(sail));
  });
