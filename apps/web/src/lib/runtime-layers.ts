import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { WorkOSClient } from "#/lib/workos-client";

export const UserAgentHttpClientLayer = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, HttpClient.mapRequest(HttpClientRequest.setHeader("user-agent", "Multibox"))),
).pipe(Layer.provide(FetchHttpClient.layer));

export const ServiceClientsLayer = WorkOSClient.layer.pipe(Layer.provideMerge(UserAgentHttpClientLayer));

export const appMemoMap = Layer.makeMemoMapUnsafe();
