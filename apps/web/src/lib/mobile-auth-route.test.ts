import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const workos = vi.hoisted(() => ({ failure: { message: "", status: undefined as number | undefined } }));

vi.mock("@workos/authkit-tanstack-react-start", () => ({ getAuth: async () => ({ user: null }) }));
vi.mock("#/lib/workos-client", async (importOriginal) => {
  const original = await importOriginal<typeof import("#/lib/workos-client")>();
  const authenticateWithRefreshToken = async () => {
    throw Object.assign(new Error(workos.failure.message), { status: workos.failure.status });
  };
  return {
    ...original,
    WorkOSClient: Object.assign(original.WorkOSClient, {
      layer: original.WorkOSClient.layerTest({ userManagement: { authenticateWithRefreshToken } as never }),
    }),
  };
});

import { Route as MobileAuthRoute } from "#/routes/api/mobile/auth";

const refresh = async (failure: { message: string; status?: number }) => {
  workos.failure = { message: failure.message, status: failure.status };
  const handlers = MobileAuthRoute.options.server?.handlers;
  if (!handlers || typeof handlers === "function") throw new Error("Expected POST handlers.");
  const response = await handlers.POST?.({
    request: new Request("https://multibox.test/api/mobile/auth", {
      method: "POST",
      body: JSON.stringify({ action: "refresh", refreshToken: "refresh-token" }),
    }),
  } as never);
  if (!(response instanceof Response)) throw new Error("Expected a response.");
  return { status: response.status, body: await response.json() };
};

describe("mobile sign-in failures", () => {
  afterEach(() => vi.restoreAllMocks());

  const errorLogs = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.map((args) => args.map(String).join(" ")).filter((line) => line.includes("ERROR"));

  it("answers 401 without logging when WorkOS rejects the session", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await refresh({ message: "invalid_grant", status: 400 })).toEqual({ status: 401, body: { error: "Authentication failed." } });
    expect(errorLogs(log)).toEqual([]);
  });

  it.each([
    ["WorkOS fails", { message: "WorkOS is down", status: 500 }],
    ["WorkOS limits the rate", { message: "Too many requests", status: 429 }],
    ["WorkOS cannot be reached", { message: "fetch failed" }],
  ])("answers 502 and logs the cause when %s, so the app keeps its session", async (_, failure) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await refresh(failure)).toEqual({
      status: 502, body: { code: "AUTHENTICATION_UNAVAILABLE", error: "Authentication is unavailable." },
    });
    const [line] = errorLogs(log);
    expect(line).toContain("POST /api/mobile/auth failed with 502");
    expect(line).toContain(failure.message);
  });
});
