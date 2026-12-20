import { Option, Predicate, Schema } from "effect";

export const RATE_LIMITED = "RATE_LIMITED";

export const RateLimitedData = Schema.Struct({
  code: Schema.Literal(RATE_LIMITED),
  limit: Schema.String,
  message: Schema.String,
  retryAfterMs: Schema.Number,
});

export type RateLimitedData = typeof RateLimitedData.Type;

const decodeRateLimited = Schema.decodeUnknownOption(RateLimitedData);

export function rateLimitedData(error: unknown): Option.Option<RateLimitedData> {
  return Predicate.hasProperty(error, "data") ? decodeRateLimited(error.data) : Option.none();
}

export function rateLimitedMessage(error: unknown): string | undefined {
  return Option.getOrUndefined(Option.map(rateLimitedData(error), (data) => data.message));
}

export function retryAfterSeconds(retryAfterMs: number): number {
  return Math.max(1, Math.ceil(retryAfterMs / 1_000));
}

function waitText(retryAfterMs: number) {
  const seconds = retryAfterSeconds(retryAfterMs);
  if (seconds < 60) return seconds === 1 ? "1 second" : `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

export function rateLimitMessage(activity: string, retryAfterMs: number): string {
  return `Too many ${activity} in a short time. Try again in ${waitText(retryAfterMs)}.`;
}
