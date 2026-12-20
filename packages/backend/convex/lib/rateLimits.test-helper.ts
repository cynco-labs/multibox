import { Effect } from "effect";

import type { checkRateLimit as CheckRateLimit, consumeRateLimit as ConsumeRateLimit } from "./rateLimits";

export const consumeRateLimit: typeof ConsumeRateLimit = () => Effect.succeed(undefined);
export const checkRateLimit: typeof CheckRateLimit = () => Effect.succeed(undefined);
