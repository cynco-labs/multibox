import { rateLimitedMessage } from "@multibox/shared/rate-limit";
import { ConvexError, type Value } from "convex/values";
import { Predicate } from "effect";

const convexMessage = (error: ConvexError<Value>) =>
  Predicate.hasProperty(error.data, "message") && Predicate.isString(error.data.message) ? error.data.message : undefined;

export function userErrorMessage(error: unknown, fallback: string): string {
  const limited = rateLimitedMessage(error);
  if (limited) return limited;
  if (error instanceof ConvexError) return convexMessage(error) ?? fallback;
  return error instanceof Error ? error.message : fallback;
}
