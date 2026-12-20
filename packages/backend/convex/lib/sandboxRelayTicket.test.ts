import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, beforeEach, vi } from "vite-plus/test";

import { issueRelayTicket, openRelayTicket, RELAY_TICKET_TTL_MS } from "./sandboxRelayTicket";

const grant = { sandboxId: "sail:sb_1", ownerId: "owner", kind: "terminal" as const, workDir: "/home/user/repo" };

describe("sandbox relay tickets", () => {
  beforeEach(() => vi.stubEnv("MULTIBOX_ENV_SECRET", "test-secret"));
  afterEach(() => vi.unstubAllEnvs());

  it.effect("opens a ticket it issued until it expires", () => Effect.gen(function* () {
    const ticket = yield* issueRelayTicket(grant);
    expect(yield* openRelayTicket(ticket)).toEqual({ ...grant, expiresAt: RELAY_TICKET_TTL_MS });
    yield* TestClock.adjust(RELAY_TICKET_TTL_MS);
    const expired = yield* Effect.flip(openRelayTicket(ticket));
    expect(expired).toMatchObject({ code: "SANDBOX_RELAY_TICKET_INVALID" });
  }));

  it.effect("refuses a changed grant, a foreign signature and garbage", () => Effect.gen(function* () {
    const ticket = yield* issueRelayTicket(grant);
    const [, signature] = ticket.split(".");
    const forged = `${btoa(JSON.stringify({ ...grant, ownerId: "attacker", expiresAt: RELAY_TICKET_TTL_MS })).replace(/=+$/, "")}.${signature}`;
    vi.stubEnv("MULTIBOX_ENV_SECRET", "other-secret");
    const foreign = yield* Effect.flip(openRelayTicket(ticket));
    vi.stubEnv("MULTIBOX_ENV_SECRET", "test-secret");
    for (const failure of [foreign, yield* Effect.flip(openRelayTicket(forged)), yield* Effect.flip(openRelayTicket("not-a-ticket")), yield* Effect.flip(openRelayTicket(`${ticket}.extra`))]) {
      expect(failure).toMatchObject({ code: "SANDBOX_RELAY_TICKET_INVALID" });
    }
  }));
});
