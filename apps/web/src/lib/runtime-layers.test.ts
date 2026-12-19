import { Effect } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { describe, expect, it, vi } from "vite-plus/test";

import { UserAgentHttpClientLayer } from "./runtime-layers";

describe("UserAgentHttpClientLayer", () => {
  it("sends a User-Agent, which GitHub requires and Workers fetch omits", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response("{}"));
    await Effect.runPromise(HttpClient.get("https://api.github.com/user").pipe(
      Effect.provide(UserAgentHttpClientLayer),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ));
    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get("user-agent")).toBe("Multibox");
  });
});
