import "@tanstack/react-start/server-only";

import type { AgentProvider } from "@kael/backend/convex/lib/projectSettings";
import type { LanguageModelUsage } from "ai";
import { Effect, Option, Schema } from "effect";

import { modelsDevListings } from "#/lib/models-dev-server";

const Rates = Schema.Struct({
  input: Schema.Finite,
  output: Schema.Finite,
  cache_read: Schema.optionalKey(Schema.Finite),
  cache_write: Schema.optionalKey(Schema.Finite),
});

const ModelPrice = Schema.Struct({
  ...Rates.fields,
  tiers: Schema.optionalKey(Schema.Array(Schema.Struct({
    ...Rates.fields,
    tier: Schema.Struct({ type: Schema.Literal("context"), size: Schema.Finite }),
  }))),
});

export type ModelPrice = typeof ModelPrice.Type;

const decodePrice = Schema.decodeUnknownOption(ModelPrice);
const decodeLimit = Schema.decodeUnknownOption(Schema.Struct({ context: Schema.Finite, input: Schema.optionalKey(Schema.Finite) }));

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

export function stepCost(price: ModelPrice, usage: LanguageModelUsage) {
  const input = usage.inputTokens ?? 0;
  const cacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  const cacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
  const fresh = usage.inputTokenDetails?.noCacheTokens ?? Math.max(0, input - cacheRead - cacheWrite);
  const hourLong = field(field(usage.raw, "cache_creation"), "ephemeral_1h_input_tokens");
  const hourWrite = typeof hourLong === "number" ? Math.min(hourLong, cacheWrite) : 0;
  const rates = price.tiers?.filter(({ tier }) => input > tier.size).sort((left, right) => right.tier.size - left.tier.size)[0] ?? price;
  return (
    fresh * rates.input
    + cacheRead * (rates.cache_read ?? rates.input)
    + (cacheWrite - hourWrite) * (rates.cache_write ?? rates.input)
    + hourWrite * rates.input * 2
    + (usage.outputTokens ?? 0) * rates.output
  ) / 1_000_000;
}

export const modelListing = Effect.fn("modelListing")(function* (provider: AgentProvider, modelId: string) {
  const listed = field(field((yield* modelsDevListings)[provider], "models"), modelId);
  return {
    price: Option.getOrUndefined(decodePrice(field(listed, "cost"))),
    inputLimit: Option.getOrUndefined(Option.map(decodeLimit(field(listed, "limit")), ({ context, input }) => input ?? context)),
  };
});
