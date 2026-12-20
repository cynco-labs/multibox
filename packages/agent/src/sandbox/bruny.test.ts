import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { afterEach, vi } from "vite-plus/test";

import { withSandboxApiKeys } from "./api-keys";
import { BRUNY_ACTIVE_SECONDS, BRUNY_TEMPLATE, BrunyApi, brunyBackend, pauseIdleBrunySandboxes } from "./bruny";

type Route = (request: Request, url: URL) => Response | Promise<Response>;

const API = "/e2b-api";

function fakeBruny(routes: Record<string, Route>) {
  const requests: Request[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    const url = new URL(request.url);
    const route = url.host === "app.bruny.dev" ? routes[`${request.method} ${url.pathname.slice(API.length)}`] : undefined;
    return route ? route(request, url) : Response.json({ code: 404, message: "not found", error_code: "not_found" }, { status: 404 });
  });
  return requests;
}

const key = withSandboxApiKeys((backend) => Effect.succeed(backend === "bruny" ? Option.some("abx_test") : Option.none()));
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Bruny idle machines", () => {
  it.live("pauses Multibox machines close to their deadline, so Bruny never deletes them, and leaves the rest alone", () => Effect.gen(function* () {
    const paused: string[] = [];
    const requests = fakeBruny({
      "GET /v2/sandboxes": (_request, url) => url.searchParams.get("nextToken")
        ? Response.json([{ sandboxID: "s4", state: "running", metadata: { "multibox-project-id": "p1" }, endAt: inMinutes(1) }])
        : Response.json([
          { sandboxID: "s1", state: "running", metadata: { "multibox-project-id": "p1" }, endAt: inMinutes(3) },
          { sandboxID: "s2", state: "running", metadata: { "multibox-project-id": "p1" }, endAt: inMinutes(14) },
          { sandboxID: "s3", state: "running", metadata: { other: "app" }, endAt: inMinutes(1) },
        ], { headers: { "x-next-token": "page-2" } }),
      "POST /sandboxes/s1/pause": () => {
        paused.push("s1");
        return new Response(null, { status: 204 });
      },
      "POST /sandboxes/s4/pause": () => {
        paused.push("s4");
        return Response.json({ code: 409, message: "already paused", error_code: "invalid_state" }, { status: 409 });
      },
    });
    expect(yield* pauseIdleBrunySandboxes("abx_test")).toBe(2);
    expect(paused.sort()).toEqual(["s1", "s4"]);
    const list = requests.find((request) => request.method === "GET");
    expect(new URL(list!.url).searchParams.get("state")).toBe("running");
    expect(list!.headers.get("x-api-key")).toBe("abx_test");
  }));
});

describe("Bruny backend", () => {
  it.effect("reports a paused machine as stopped and a deleted one as deleted, without resuming it", () => Effect.gen(function* () {
    const requests = fakeBruny({
      "GET /sandboxes/s1": () => Response.json({ sandboxID: "s1", state: "paused", metadata: { "multibox-project-id": "p1" } }),
    });
    const bruny = brunyBackend(BrunyApi.make());
    expect(yield* bruny.status("bruny:s1")).toEqual({ status: "stopped", rawState: "paused" });
    expect(yield* bruny.status("bruny:s2")).toEqual({ status: "unknown", rawState: "deleted" });
    const inspect = yield* bruny.inspect("bruny:s1").pipe(Effect.flip);
    expect(inspect.reason._tag).toBe("SandboxRuntimeNotStartedError");
    expect(requests.every((request) => request.method === "GET")).toBe(true);
  }).pipe(key));

  it.effect("creates from Multibox's Bruny size with no hard deadline, through Bruny's E2B API", () => Effect.gen(function* () {
    const requests = fakeBruny({
      "POST /v2/sandboxes": () => Response.json({ code: 402, message: "card_required" }, { status: 402 }),
    });
    const error = yield* brunyBackend(BrunyApi.make()).create({ backend: "bruny", labels: { "multibox-project-id": "p1" } }).pipe(Effect.flip);
    expect(error.reason).toMatchObject({ _tag: "SandboxRefused", message: "Bruny needs a payment card on your account before it starts machines. Add one in Bruny, then try again." });
    const body = yield* Effect.promise(() => requests[0]!.json()) as Effect.Effect<Record<string, unknown>>;
    expect(requests[0]!.url).toBe("https://app.bruny.dev/e2b-api/v2/sandboxes");
    expect(body.templateID).toBe(BRUNY_TEMPLATE);
    expect(body.timeout).toBeUndefined();
    expect(body.metadata).toMatchObject({ "multibox-project-id": "p1" });
    expect(BRUNY_ACTIVE_SECONDS).toBe(900);
  }).pipe(key));

  it("offers no fork, snapshot, desktop, browser, terminal or ports", () => {
    const bruny = brunyBackend(BrunyApi.make());
    expect([bruny.fork, bruny.snapshot, bruny.deleteSnapshot, bruny.streamUrl, bruny.hostPort]).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});
