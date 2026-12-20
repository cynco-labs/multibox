import { SandboxError, SandboxNotFound, SandboxRefused } from "@multibox/agent/sandbox";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vite-plus/test";

import { releaseAccountMachines } from "./accountDeletionActions";
import { BoatOAuthError } from "./lib/boatOAuth";
import { actionContext, fakeActionCtx, fakeBoatOAuth, fakeSandboxes, mutationNames } from "./lib/effect.test-helper";

const pages: Record<string, Record<string, unknown>> = {
  "accountDeletion:threadMachinesInternal|": { sandboxIds: ["thread-a", "shared"], snapshots: [], cursor: "2", isDone: false },
  "accountDeletion:threadMachinesInternal|2": { sandboxIds: ["thread-gone"], snapshots: [], cursor: "3", isDone: true },
  "accountDeletion:projectMachinesInternal|": { sandboxIds: ["shared", "project-broken"], snapshots: ["setup-1"], cursor: "1", isDone: true },
};

function context(refreshToken: string | null) {
  return fakeActionCtx((name, args) => {
    if (name === "boatAccounts:removeInternal") return refreshToken;
    return pages[`${name}|${typeof args.cursor === "string" ? args.cursor : ""}`];
  }, "owner");
}

const refused = (sandboxId: string) => Effect.fail(new SandboxError({ sandboxId, reason: new SandboxRefused({ message: "Provider refused" }) }));
const missing = (sandboxId: string) => Effect.fail(new SandboxError({ sandboxId, reason: new SandboxNotFound({ message: "Gone" }) }));

describe("releasing an account's machines", () => {
  it.effect("deletes every machine and setup snapshot once, carries on past failures, then disconnects Boat", () => Effect.gen(function* () {
    const ctx = context("boat-refresh");
    const deleted: string[] = [];
    const deleteMachine = vi.fn((sandboxId: string) => {
      if (sandboxId === "project-broken") return refused(sandboxId);
      if (sandboxId === "thread-gone") return missing(sandboxId);
      return Effect.sync(() => void deleted.push(sandboxId));
    });
    const deleteSnapshot = vi.fn((name: string) => Effect.sync(() => void deleted.push(name)));
    const revoke = vi.fn(() => Effect.void);
    const { layer } = fakeSandboxes({ overrides: { delete: deleteMachine, deleteSnapshot } });

    const result = yield* releaseAccountMachines("owner").pipe(Effect.provide([actionContext(ctx), layer, fakeBoatOAuth({ revoke })]));

    expect(result).toEqual({ machines: 5, failed: 1 });
    expect(deleteMachine).toHaveBeenCalledTimes(4);
    expect(deleted.sort()).toEqual(["setup-1", "shared", "thread-a"]);
    expect(mutationNames(ctx)).toEqual(["boatAccounts:removeInternal"]);
    expect(ctx.runMutation.mock.calls[0]?.[1]).toEqual({ authorId: "owner" });
    expect(revoke).toHaveBeenCalledWith("boat-refresh");
  }));

  it.effect("still forgets the Boat connection when Boat refuses the revocation", () => Effect.gen(function* () {
    const ctx = context("boat-refresh");
    const { layer } = fakeSandboxes({ overrides: { delete: () => Effect.void, deleteSnapshot: () => Effect.void } });
    const oauth = fakeBoatOAuth({ revoke: () => Effect.fail(new BoatOAuthError({ message: "Boat is down", revoked: false })) });

    const result = yield* releaseAccountMachines("owner").pipe(Effect.provide([actionContext(ctx), layer, oauth]));

    expect(result).toEqual({ machines: 5, failed: 0 });
    expect(mutationNames(ctx)).toEqual(["boatAccounts:removeInternal"]);
  }));

  it.effect("skips revocation when the user never connected Boat", () => Effect.gen(function* () {
    const ctx = context(null);
    const revoke = vi.fn(() => Effect.void);
    const { layer } = fakeSandboxes({ overrides: { delete: () => Effect.void, deleteSnapshot: () => Effect.void } });

    yield* releaseAccountMachines("owner").pipe(Effect.provide([actionContext(ctx), layer, fakeBoatOAuth({ revoke })]));

    expect(revoke).not.toHaveBeenCalled();
  }));
});
