import { Effect } from "effect";

import type {
  checkRateLimit as CheckRateLimit,
  consumeRateLimit as ConsumeRateLimit,
  resetUserRateLimits as ResetUserRateLimits,
} from "./rateLimits";

export const resetKeys: string[] = [];

export const consumeRateLimit: typeof ConsumeRateLimit = () => Effect.succeed(undefined);
export const checkRateLimit: typeof CheckRateLimit = () => Effect.succeed(undefined);
export const resetUserRateLimits: typeof ResetUserRateLimits = (key) => Effect.sync(() => {
  resetKeys.push(key);
});
