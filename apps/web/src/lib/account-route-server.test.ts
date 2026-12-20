import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  signedIn: true,
  deleteAccount: vi.fn(),
  clearSession: vi.fn(),
}));

vi.mock("@workos/authkit-tanstack-react-start", () => ({
  getAuth: async () => mocks.signedIn
    ? {
        user: { id: "user-1", firstName: "Ada", lastName: "Lovelace", email: "ada@example.com" },
        accessToken: "workos-token",
        sessionId: "session-1",
      }
    : { user: null },
  getAuthkit: async () => ({ clearSession: mocks.clearSession }),
}));

vi.mock("#/lib/account-deletion-server", async (importOriginal) => ({
  ...await importOriginal<typeof import("#/lib/account-deletion-server")>(),
  deleteAccount: mocks.deleteAccount,
}));

import { Route } from "#/routes/api/account";

const remove = (body: unknown, headers: Record<string, string> = {}) => {
  const handlers = Route.options.server?.handlers as Record<string, (context: never) => Promise<Response>>;
  return handlers.DELETE!({
    request: new Request("https://multibox.test/api/account", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  } as never);
};

afterEach(() => {
  mocks.signedIn = true;
  mocks.deleteAccount.mockReset();
  mocks.clearSession.mockReset();
});

describe("DELETE /api/account", () => {
  it("deletes the signed-in user's account and clears the session cookie", async () => {
    mocks.deleteAccount.mockReturnValue(Effect.void);
    mocks.clearSession.mockResolvedValue({
      response: new Response(null, { headers: { "Set-Cookie": "wos-session=; Max-Age=0; Path=/" } }),
    });

    const response = await remove({ confirmation: "  Delete My Account " });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true });
    expect(response.headers.get("set-cookie")).toBe("wos-session=; Max-Age=0; Path=/");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.deleteAccount).toHaveBeenCalledWith(expect.objectContaining({ user: expect.objectContaining({ id: "user-1" }) }));
  });

  it("refuses without the typed confirmation", async () => {
    for (const body of [{ confirmation: "delete" }, {}, "delete my account"]) {
      const response = await remove(body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "NOT_CONFIRMED" });
    }
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
  });

  it("refuses when nobody is signed in", async () => {
    mocks.signedIn = false;
    const response = await remove({ confirmation: "delete my account" });
    expect(response.status).toBe(401);
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
  });

  it("refuses a cookie request from another site", async () => {
    const response = await remove({ confirmation: "delete my account" }, { cookie: "wos-session=abc", origin: "https://evil.test" });
    expect(response.status).toBe(403);
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
  });

  it("reports a failure without clearing the session so the user can retry", async () => {
    mocks.deleteAccount.mockReturnValue(Effect.fail(new Error("Convex is down")));
    const response = await remove({ confirmation: "delete my account" });
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_DELETION_FAILED" });
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(mocks.clearSession).not.toHaveBeenCalled();
  });
});
