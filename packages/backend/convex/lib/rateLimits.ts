import { HOUR, RateLimiter, type RateLimitConfig } from "@convex-dev/rate-limiter";
import { rateLimitMessage } from "@kael/shared/rate-limit";
import { Effect } from "effect";

import { components } from "../_generated/api";
import { ClientError, RateLimited } from "./errors";
import { withMutationCtx, withQueryCtx } from "./functions";

export const RATE_LIMITS = {
  agentTurn: { kind: "token bucket", rate: 600, period: HOUR, capacity: 100 },
  threadCreate: { kind: "token bucket", rate: 120, period: HOUR, capacity: 40 },
  agentSpawn: { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  projectCreate: { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  imageUpload: { kind: "token bucket", rate: 300, period: HOUR, capacity: 100 },
  driveUpload: { kind: "token bucket", rate: 1_000, period: HOUR, capacity: 1_000 },
  githubApi: { kind: "token bucket", rate: 1_200, period: HOUR, capacity: 120 },
  harnessConnect: { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  mcpServer: { kind: "token bucket", rate: 120, period: HOUR, capacity: 40 },
  githubWebhook: { kind: "token bucket", rate: 3_600, period: HOUR, capacity: 600 },
  automationWebhook: { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
} satisfies Record<string, RateLimitConfig>;

export type RateLimitName = keyof typeof RATE_LIMITS;

const ACTIVITIES: Record<RateLimitName, string> = {
  agentTurn: "agent turns",
  threadCreate: "new threads",
  agentSpawn: "new subagents and crew threads",
  projectCreate: "new projects",
  imageUpload: "image uploads",
  driveUpload: "Drive uploads",
  githubApi: "GitHub requests",
  harnessConnect: "model connection changes",
  mcpServer: "MCP server changes and tests",
  githubWebhook: "GitHub webhook deliveries",
  automationWebhook: "webhook calls to this automation",
};

const rateLimiter = new RateLimiter(components.rateLimiter, RATE_LIMITS);

const rateLimited = (name: RateLimitName, retryAfter: number) => {
  const retryAfterMs = Math.ceil(retryAfter);
  return new RateLimited({ limit: name, retryAfterMs, message: rateLimitMessage(ACTIVITIES[name], retryAfterMs) });
};

export const consumeRateLimit = Effect.fnUntraced(function* (name: RateLimitName, key: string, count = 1) {
  const { capacity } = RATE_LIMITS[name];
  if (count > capacity) {
    return yield* new ClientError({ code: "TOO_MANY_AT_ONCE", message: `Send at most ${capacity} ${ACTIVITIES[name]} at once.` });
  }
  const status = yield* withMutationCtx((ctx) => rateLimiter.limit(ctx, name, { key, count }));
  if (!status.ok) return yield* rateLimited(name, status.retryAfter);
});

const isRateLimitName = (name: string): name is RateLimitName => name in RATE_LIMITS;

export const USER_RATE_LIMITS = Object.keys(RATE_LIMITS).filter(isRateLimitName)
  .filter((name) => name !== "githubWebhook" && name !== "automationWebhook");

export const resetUserRateLimits = Effect.fnUntraced(function* (key: string) {
  yield* Effect.forEach(USER_RATE_LIMITS, (name) => withMutationCtx((ctx) => rateLimiter.reset(ctx, name, { key })), { discard: true });
});

export const checkRateLimit = Effect.fnUntraced(function* (name: RateLimitName, key: string) {
  const status = yield* withQueryCtx((ctx) => rateLimiter.check(ctx, name, { key }));
  if (!status.ok) return yield* rateLimited(name, status.retryAfter);
});
