import { vi } from "vite-plus/test";

const convex = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; token: string }>,
  runs: { succeeded: 0, failed: 0, cancelled: 0, failedThreads: 0 },
}));

vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("convex/nextjs", async () => {
  const { getFunctionName } = await import("convex/server");
  const record = async (ref: Parameters<typeof getFunctionName>[0], _args: unknown, options: { token: string }) => {
    convex.calls.push({ name: getFunctionName(ref), token: options.token });
    return convex.runs;
  };
  return { fetchQuery: record, fetchMutation: record, fetchAction: record };
});

import { ConfigProvider, Effect } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { decodeJwt, exportPKCS8, generateKeyPair } from "jose";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { checkHealth, RUN_FAILURE_ALERT, runFailureAlert } from "./health-server";
import { ServerRuntime } from "./server-runtime";

const runs = (counts: Partial<typeof convex.runs>) => ({ succeeded: 0, failed: 0, cancelled: 0, failedThreads: 0, ...counts });

describe("the run failure alert", () => {
  it("fires at its thresholds and names the numbers", () => {
    expect(RUN_FAILURE_ALERT).toEqual({ failedRuns: 5, failedThreads: 3, failedShare: 0.5 });
    expect(runFailureAlert(runs({ failed: 5, failedThreads: 3, succeeded: 4, cancelled: 1 })))
      .toBe("5 of 10 agent runs that finished in the last 60 minutes failed, on 3 threads (4 succeeded, 1 cancelled).");
  });

  it.each([
    ["fewer than 5 runs failed", runs({ failed: 4, failedThreads: 4 })],
    ["the failures are on fewer than 3 threads", runs({ failed: 20, failedThreads: 2 })],
    ["fewer than half of the finished runs failed", runs({ failed: 5, failedThreads: 5, succeeded: 5, cancelled: 1 })],
    ["nothing ran", runs({})],
  ])("stays quiet when %s", (_, counts) => {
    expect(runFailureAlert(counts)).toBeUndefined();
  });
});

describe("the health check", () => {
  const requested: string[] = [];
  const site = (answer: number | "down") => HttpClient.make((request, url) => {
    requested.push(url.toString());
    return answer === "down"
      ? Effect.fail(new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request, description: "connection refused" }) }))
      : Effect.succeed(HttpClientResponse.fromWeb(request, new Response("", { status: answer })));
  });
  let privateKey = "";
  const check = (answer: number | "down", webUrl: string | null = "https://multibox.test/") =>
    ServerRuntime.runPromise(checkHealth().pipe(
      Effect.provideService(HttpClient.HttpClient, site(answer)),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({
        env: {
          VITE_CONVEX_URL: "https://example.convex.cloud",
          MULTIBOX_SERVER_JWT_PRIVATE_KEY: privateKey,
          ...(webUrl === null ? {} : { MULTIBOX_WEB_URL: webUrl }),
        },
      })),
    ));

  beforeAll(async () => {
    const { privateKey: key } = await generateKeyPair("ES256", { extractable: true });
    privateKey = (await exportPKCS8(key)).replaceAll("\n", "\\n");
  });
  beforeEach(() => {
    requested.length = 0;
    convex.calls.length = 0;
    convex.runs = runs({ succeeded: 9, failed: 1, failedThreads: 1 });
  });

  it("passes when the site answers 200 and runs are healthy, reading outcomes as the server", async () => {
    expect(await check(200)).toEqual({ site: "up", runs: convex.runs });
    expect(requested).toEqual(["https://multibox.test/"]);
    expect(convex.calls.map(({ name, token }) => ({ name, sub: decodeJwt(token).sub })))
      .toEqual([{ name: "runOutcomes:recent", sub: "multibox:server" }]);
  });

  it("fails when the site is down or answers anything but 200", async () => {
    await expect(check("down")).rejects.toThrow(/^https:\/\/multibox\.test\/ did not answer: /);
    await expect(check(503)).rejects.toThrow("https://multibox.test/ answered 503, expected 200.");
  });

  it("fails with both problems when runs fail too", async () => {
    convex.runs = runs({ failed: 6, failedThreads: 3, succeeded: 2 });
    await expect(check(502)).rejects.toMatchObject({
      _tag: "HealthCheckFailed",
      message: "https://multibox.test/ answered 502, expected 200. "
        + "6 of 8 agent runs that finished in the last 60 minutes failed, on 3 threads (2 succeeded, 0 cancelled).",
    });
  });

  it("skips the site without MULTIBOX_WEB_URL", async () => {
    expect(await check("down", null)).toEqual({ site: "not checked", runs: convex.runs });
    expect(requested).toEqual([]);
  });
});
