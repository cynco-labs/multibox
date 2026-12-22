import { v } from "convex/values";
import { Effect } from "effect";

import { mutation, query } from "./_generated/server";
import { currentUserId, runMutationHandler, runQueryHandler } from "./lib/functions";
import { checkRateLimit, consumeRateLimit } from "./lib/rateLimits";
import { requireServer } from "./lib/serverIdentity";

export const checkAgentTurn = query({
  args: {},
  returns: v.null(),
  handler: (ctx) => runQueryHandler(ctx, Effect.gen(function* () {
    yield* checkRateLimit("agentTurn", yield* currentUserId);
    return null;
  })),
});

export const consumeRoute = mutation({
  args: { name: v.union(v.literal("githubApi"), v.literal("harnessConnect"), v.literal("mcpServer")) },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    yield* consumeRateLimit(args.name, yield* currentUserId);
    return null;
  })),
});

export const consumeWebhook = mutation({
  args: { source: v.string() },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    yield* requireServer;
    yield* consumeRateLimit("githubWebhook", args.source);
    return null;
  })),
});
