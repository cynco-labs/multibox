import { BoatCredentials, SailCredentials } from "@multibox/agent/sandbox";
import { getFunctionName } from "convex/server";
import { Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";

import { AgentConvex, withAgentSandboxes } from "#/trigger/convex";

describe("agent sandbox credentials", () => {
  it("looks up Boat and Sail with the thread's newest grant, even from a source an earlier turn captured", async () => {
    const calls: Array<{ name: string; args: unknown }> = [];
    const convex = Layer.succeed(AgentConvex, AgentConvex.of({
      action: (ref, args) => Effect.sync(() => {
        calls.push({ name: getFunctionName(ref), args });
        return (getFunctionName(ref) === "sailAccounts:apiKeyFromAgent" ? "sk_user" : { accessToken: "boat_token", expiresAt: 1 }) as never;
      }),
    }));
    const captureSource = Effect.map(Effect.all([Effect.service(BoatCredentials), Effect.service(SailCredentials)]), ([boat, sail]) =>
      Effect.all([Option.getOrThrow(boat), Option.getOrThrow(sail)]));

    const earlier = await Effect.runPromise(captureSource.pipe(
      withAgentSandboxes({ threadId: "thread-1", assistantMessageId: "message-1", persistenceToken: "turn-1" }),
      Effect.provide(convex),
    ));
    await Effect.runPromise(Effect.void.pipe(
      withAgentSandboxes({ threadId: "thread-1", assistantMessageId: "message-2", persistenceToken: "turn-2" }),
      Effect.provide(convex),
    ));
    const [token, key] = await Effect.runPromise(earlier);

    expect(Option.getOrThrow(token).accessToken).toBe("boat_token");
    expect(Option.getOrThrow(key)).toBe("sk_user");
    const newest = { threadId: "thread-1", assistantMessageId: "message-2", persistenceToken: "turn-2" };
    expect(calls).toEqual([
      { name: "boatAccounts:accessTokenFromAgent", args: newest },
      { name: "sailAccounts:apiKeyFromAgent", args: newest },
    ]);
  });
});
