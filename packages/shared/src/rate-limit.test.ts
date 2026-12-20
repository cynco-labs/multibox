import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";

import { rateLimitedData, rateLimitedMessage, rateLimitMessage, retryAfterSeconds } from "./rate-limit";

const data = { code: "RATE_LIMITED", limit: "threadCreate", message: "Too many new threads in a short time. Try again in 2 minutes.", retryAfterMs: 90_000 };

describe("rate limit errors", () => {
  it("reads the limit from a Convex error's data", () => {
    expect(Option.getOrUndefined(rateLimitedData({ data }))).toEqual(data);
    expect(rateLimitedMessage({ data })).toBe(data.message);
  });

  it("ignores other errors", () => {
    expect(rateLimitedMessage(new Error("boom"))).toBeUndefined();
    expect(rateLimitedMessage({ data: { code: "UNAUTHORIZED" } })).toBeUndefined();
    expect(rateLimitedMessage(undefined)).toBeUndefined();
  });

  it("rounds the wait up to whole seconds and never below one", () => {
    expect(retryAfterSeconds(0)).toBe(1);
    expect(retryAfterSeconds(1_001)).toBe(2);
  });

  it("says how long to wait in the largest whole unit", () => {
    expect(rateLimitMessage("agent turns", 1_000)).toBe("Too many agent turns in a short time. Try again in 1 second.");
    expect(rateLimitMessage("agent turns", 45_000)).toBe("Too many agent turns in a short time. Try again in 45 seconds.");
    expect(rateLimitMessage("agent turns", 61_000)).toBe("Too many agent turns in a short time. Try again in 2 minutes.");
    expect(rateLimitMessage("agent turns", 3_600_000)).toBe("Too many agent turns in a short time. Try again in 1 hour.");
  });
});
