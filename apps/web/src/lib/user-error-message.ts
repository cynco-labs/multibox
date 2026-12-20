import { rateLimitedMessage } from "@multibox/shared/rate-limit";

export function userErrorMessage(error: unknown, fallback: string): string {
  return rateLimitedMessage(error) ?? (error instanceof Error ? error.message : fallback);
}
