"use node";

import { isSailId, nativeSailId } from "@multibox/agent/sandbox";
import { v } from "convex/values";
import { Effect, Option } from "effect";

import { action } from "./_generated/server";
import { ClientError, reportAs } from "./lib/errors";
import { runNodeAction } from "./lib/nodeRuntime";
import { apiKeyFor } from "./lib/sandboxKeys";
import { openRelayTicket } from "./lib/sandboxRelayTicket";
import { requireServer } from "./lib/serverIdentity";

export interface RelayTarget {
  apiKey: string;
  sailboxId: string;
  kind: "terminal" | "desktop";
  workDir: string;
}

const redeemTicket = Effect.fn("SandboxRelay.redeem")(function* (ticket: string) {
  yield* requireServer;
  const grant = yield* openRelayTicket(ticket);
  if (!isSailId(grant.sandboxId)) {
    return yield* new ClientError({ code: "SANDBOX_RELAY_UNSUPPORTED", message: "This sandbox does not open through Multibox's relay." });
  }
  const apiKey = yield* apiKeyFor(grant.ownerId, "sail");
  if (Option.isNone(apiKey)) {
    return yield* new ClientError({ code: "SAIL_KEY_MISSING", message: "Add your Sail API key in Settings to open this sandbox." });
  }
  return { apiKey: apiKey.value, sailboxId: nativeSailId(grant.sandboxId), kind: grant.kind, workDir: grant.workDir } satisfies RelayTarget;
});

export const redeem = action({
  args: { ticket: v.string() },
  returns: v.object({
    apiKey: v.string(),
    sailboxId: v.string(),
    kind: v.union(v.literal("terminal"), v.literal("desktop")),
    workDir: v.string(),
  }),
  handler: (ctx, args): Promise<RelayTarget> => runNodeAction(ctx, redeemTicket(args.ticket).pipe(reportAs("SANDBOX_RELAY_FAILED"))),
});
