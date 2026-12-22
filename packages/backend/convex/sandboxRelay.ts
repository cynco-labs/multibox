"use node";

import { isSailId, nativeSailId, Sandboxes } from "@kael/agent/sandbox";
import { type Infer, v } from "convex/values";
import { Effect, Option } from "effect";

import { action } from "./_generated/server";
import { ClientError, reportAs } from "./lib/errors";
import { runNodeAction } from "./lib/nodeRuntime";
import { apiKeyFor } from "./lib/sandboxKeys";
import { asSandboxOwner } from "./lib/sandboxOwner";
import { openRelayTicket, TERMINAL_PORT } from "./lib/sandboxRelayTicket";
import { requireServer } from "./lib/serverIdentity";

const relayTarget = v.union(
  v.object({
    type: v.literal("sail"),
    apiKey: v.string(),
    sailboxId: v.string(),
    kind: v.union(v.literal("terminal"), v.literal("desktop")),
    workDir: v.string(),
  }),
  v.object({
    type: v.literal("port"),
    url: v.string(),
    headers: v.record(v.string(), v.string()),
    workDir: v.string(),
  }),
);
export type RelayTarget = Infer<typeof relayTarget>;
export type SailRelayTarget = Extract<RelayTarget, { type: "sail" }>;
export type PortRelayTarget = Extract<RelayTarget, { type: "port" }>;

const redeemTicket = Effect.fn("SandboxRelay.redeem")(function* (ticket: string) {
  yield* requireServer;
  const grant = yield* openRelayTicket(ticket);
  if (!isSailId(grant.sandboxId)) {
    if (grant.kind !== "terminal") {
      return yield* new ClientError({ code: "SANDBOX_RELAY_UNSUPPORTED", message: "This sandbox does not have a desktop." });
    }
    const sandboxes = yield* Sandboxes;
    const { url, headers } = yield* sandboxes.portAccess(grant.sandboxId, TERMINAL_PORT).pipe(asSandboxOwner(grant.ownerId));
    return { type: "port", url, headers: { ...headers }, workDir: grant.workDir } satisfies PortRelayTarget;
  }
  const apiKey = yield* apiKeyFor(grant.ownerId, "sail");
  if (Option.isNone(apiKey)) {
    return yield* new ClientError({ code: "SAIL_KEY_MISSING", message: "Add your Sail API key in Settings to open this sandbox." });
  }
  return {
    type: "sail",
    apiKey: apiKey.value,
    sailboxId: nativeSailId(grant.sandboxId),
    kind: grant.kind,
    workDir: grant.workDir,
  } satisfies SailRelayTarget;
});

export const redeem = action({
  args: { ticket: v.string() },
  returns: relayTarget,
  handler: (ctx, args): Promise<RelayTarget> => runNodeAction(ctx, redeemTicket(args.ticket).pipe(reportAs("SANDBOX_RELAY_FAILED"))),
});
