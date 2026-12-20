"use node";

import { pauseIdleBrunySandboxes } from "@multibox/agent/sandbox";
import { v } from "convex/values";
import { Effect, Option } from "effect";

import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { runQuery } from "./lib/action";
import { runNodeAction } from "./lib/nodeRuntime";
import { apiKeyFor } from "./lib/sandboxKeys";

export const pauseIdleBrunyMachines = internalAction({
  args: {},
  returns: v.null(),
  handler: (ctx): Promise<null> => runNodeAction(ctx, Effect.gen(function* () {
    const authors = yield* runQuery(internal.sandboxKeys.authorsWithKeyInternal, { backend: "bruny" });
    yield* Effect.forEach(authors, (authorId) => apiKeyFor(authorId, "bruny").pipe(
      Effect.flatMap(Option.match({
        onNone: () => Effect.succeed(0),
        onSome: pauseIdleBrunySandboxes,
      })),
      Effect.tap((paused) => paused > 0 ? Effect.logInfo("Paused idle Bruny machines").pipe(Effect.annotateLogs({ authorId, paused })) : Effect.void),
      Effect.catch((error) => Effect.logWarning("Could not pause idle Bruny machines", error).pipe(Effect.annotateLogs({ authorId }))),
    ), { concurrency: 4, discard: true });
    return null;
  })),
});
