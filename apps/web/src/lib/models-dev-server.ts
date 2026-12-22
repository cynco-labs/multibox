import "@tanstack/react-start/server-only";

import { AGENT_PROVIDERS, type AgentProvider } from "@kael/backend/convex/lib/projectSettings";
import { Clock, Effect, Schema } from "effect";

const MODELS_DEV_URL = "https://models.dev/api.json";
const TTL_MS = 60 * 60_000;

type Listings = Partial<Record<AgentProvider, unknown>>;

const decodeListings = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown));

let cached: { listings: Listings; fetchedAt: number } | undefined;

export const modelsDevListings = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  if (cached && now - cached.fetchedAt < TTL_MS) return cached.listings;
  const listings = yield* Effect.tryPromise(async (signal) => {
    const response = await fetch(MODELS_DEV_URL, { signal, headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`models.dev answered ${response.status}.`);
    const all = decodeListings(await response.json());
    return Object.fromEntries(AGENT_PROVIDERS.map((provider) => [provider, all[provider]])) as Listings;
  }).pipe(Effect.timeout("10 seconds"));
  cached = { listings, fetchedAt: now };
  return listings;
}).pipe(
  Effect.catch((error) => Effect.as(Effect.logWarning("Could not load the models.dev list", error), cached?.listings ?? {})),
);
