import "@tanstack/react-start/server-only";

import { env } from "cloudflare:workers";
import { Effect, Predicate } from "effect";

export const MOBILE_AUTH_RATE_LIMITER = "MOBILE_AUTH_RATE_LIMITER";
export const MOBILE_AUTH_RETRY_AFTER_SECONDS = 60;
export const AUTOMATION_WEBHOOK_RATE_LIMITER = "AUTOMATION_WEBHOOK_RATE_LIMITER";
export const AUTOMATION_WEBHOOK_RETRY_AFTER_SECONDS = 60;

interface WorkersRateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

const isWorkersRateLimit = (value: unknown): value is WorkersRateLimit =>
  Predicate.hasProperty(value, "limit") && Predicate.isFunction(value.limit);

export const allowClient = (binding: string, clientIp: string | undefined) => {
  const limiter = env[binding];
  if (!isWorkersRateLimit(limiter)) return Effect.succeed(true);
  return Effect.tryPromise(() => limiter.limit({ key: clientIp ?? "unknown" })).pipe(
    Effect.map(({ success }) => success),
    Effect.catch((error) => Effect.as(Effect.logWarning(`The ${binding} rate limiter failed`, error), true)),
  );
};
