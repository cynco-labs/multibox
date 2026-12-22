import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const fakes = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  answers: {} as Record<string, unknown>,
  hint: vi.fn(async () => ({ id: "run" })),
  github: vi.fn(async () => ({ id: "run" })),
}));

vi.mock("@workos/authkit-tanstack-react-start", () => ({ getAuth: async () => ({ user: null }) }));
vi.mock("convex/nextjs", async () => {
  const { getFunctionName } = await import("convex/server");
  const answer = async (ref: Parameters<typeof getFunctionName>[0], args: Record<string, unknown>) => {
    const name = getFunctionName(ref);
    fakes.calls.push({ name, args });
    return fakes.answers[name] ?? null;
  };
  return { fetchQuery: answer, fetchMutation: answer, fetchAction: answer };
});
vi.mock("#/lib/automation-trigger", () => ({ triggerAutomationRun: fakes.hint, triggerGithubAutomations: fakes.github }));
vi.mock("#/lib/autopilot-trigger", () => ({
  triggerAutopilotForPullRequest: async () => undefined,
  triggerAutopilotForBaseBranch: async () => undefined,
  triggerAutopilotForCommit: async () => undefined,
  triggerMergedSandboxCleanup: async () => undefined,
}));

import { createHash, createHmac } from "node:crypto";

import { exportPKCS8, generateKeyPair } from "jose";

import { env } from "#/lib/cloudflare-workers.fake";
import { Route as AutomationWebhookRoute } from "#/routes/api/automations/webhook/$automationId";
import { Route as GithubWebhookRoute } from "#/routes/api/github/webhook";

const FIRE = "automations:fireWebhook";
const pending = { runId: "run-1", authorId: "user-1", status: "pending" };

async function call(init: { secret?: string; body?: string; headers?: Record<string, string>; automationId?: string } = {}) {
  const handlers = AutomationWebhookRoute.options.server?.handlers;
  if (!handlers || typeof handlers === "function") throw new Error("Expected POST handlers.");
  const automationId = init.automationId ?? "auto-1";
  const response = await handlers.POST?.({
    params: { automationId },
    request: new Request(`https://multibox.test/api/automations/webhook/${automationId}`, {
      method: "POST",
      body: init.body ?? "",
      headers: { ...(init.secret === undefined ? {} : { Authorization: `Bearer ${init.secret}` }), ...init.headers },
    }),
  } as never);
  if (!(response instanceof Response)) throw new Error("Expected a response.");
  return { status: response.status, headers: response.headers, body: await response.json() };
}

beforeEach(async () => {
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  vi.stubEnv("MULTIBOX_SERVER_JWT_PRIVATE_KEY", (await exportPKCS8(privateKey)).replaceAll("\n", "\\n"));
  vi.stubEnv("VITE_CONVEX_URL", "https://example.convex.cloud");
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", "github-secret");
  fakes.calls.length = 0;
  fakes.answers = { [FIRE]: pending };
  fakes.hint.mockClear();
  fakes.github.mockClear();
});

describe("the automation webhook", () => {
  it("passes on the secret's hash, never the secret, with the body as context", async () => {
    expect(await call({ secret: "s3cret", body: '{"build":"failed"}', headers: { "Idempotency-Key": "build-9" } }))
      .toMatchObject({ status: 202, body: { status: "pending" } });
    expect(fakes.calls).toEqual([{
      name: FIRE,
      args: {
        automationId: "auto-1",
        secretHash: createHash("sha256").update("s3cret").digest("hex"),
        deliveryKey: "build-9",
        context: '{"build":"failed"}',
      },
    }]);
    expect(fakes.hint).toHaveBeenCalledOnce();
  });

  it("gives the same answer to a missing secret, a wrong secret and an unknown automation", async () => {
    fakes.answers = {};
    const answers = [await call(), await call({ secret: "wrong" }), await call({ secret: "s3cret", automationId: "missing" })];
    for (const answer of answers) {
      expect(answer).toMatchObject({ status: 401, body: { code: "UNAUTHORIZED", error: "Unknown automation or wrong secret." } });
    }
  });

  it("refuses a body over 64 KB before it asks Convex", async () => {
    expect(await call({ secret: "s3cret", body: "x".repeat(64 * 1_024 + 1) })).toMatchObject({ status: 413 });
    expect(fakes.calls).toEqual([]);
  });

  it("limits calls per network", async () => {
    env.AUTOMATION_WEBHOOK_RATE_LIMITER = { limit: async () => ({ success: false }) };
    try {
      const limited = await call({ secret: "s3cret" });
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBe("60");
      expect(fakes.calls).toEqual([]);
    } finally {
      delete env.AUTOMATION_WEBHOOK_RATE_LIMITER;
    }
  });

  it("says why it skipped, and still accepts the call when the run cannot be handed over", async () => {
    fakes.answers = { [FIRE]: { ...pending, status: "skipped", reason: "Reached the limit of 1 run in 24 hours." } };
    expect(await call({ secret: "s3cret" })).toMatchObject({ status: 202, body: { status: "skipped", reason: "Reached the limit of 1 run in 24 hours." } });
    expect(fakes.hint).not.toHaveBeenCalled();
    fakes.answers = { [FIRE]: pending };
    fakes.hint.mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await call({ secret: "s3cret" })).toMatchObject({ status: 202 });
  });
});

describe("the GitHub webhook", () => {
  const body = JSON.stringify({
    action: "opened", repository: { id: 7, full_name: "Acme/App" }, sender: { login: "alice" },
    pull_request: { number: 12, title: "Fix", html_url: "https://github.com/acme/app/pull/12", head: { ref: "fix", sha: "abc" }, base: { ref: "main" } },
  });
  const deliver = async (secret = "github-secret") => {
    const handlers = GithubWebhookRoute.options.server?.handlers;
    if (!handlers || typeof handlers === "function") throw new Error("Expected POST handlers.");
    const response = await handlers.POST?.({
      request: new Request("https://multibox.test/api/github/webhook", {
        method: "POST",
        body,
        headers: {
          "x-github-delivery": "d1", "x-github-event": "pull_request",
          "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
        },
      }),
    } as never);
    return response instanceof Response ? response.status : undefined;
  };

  it("starts the automation task only for a signed delivery that an automation wants", async () => {
    expect(await deliver("wrong")).toBe(401);
    expect(fakes.calls).toEqual([]);
    fakes.answers = { "automations:forGithubEvent": [] };
    expect(await deliver()).toBe(202);
    expect(fakes.github).not.toHaveBeenCalled();
    const match = { automationId: "auto-1", authorId: "user-1", ownThread: false };
    fakes.answers = { "automations:forGithubEvent": [match] };
    expect(await deliver()).toBe(202);
    expect(fakes.github).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ deliveryId: "d1", automations: [match] }));
  });
});
