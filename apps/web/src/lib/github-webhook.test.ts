import { createHmac } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";

import { githubWebhookTargets, readWebhookBody, verifyGithubWebhookSignature } from "#/lib/github-webhook";

const sign = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const repository = { full_name: "Acme/App" };

describe("readWebhookBody", () => {
  const streamed = (chunks: string[]) => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  }));

  it("reads a body up to the limit", async () => {
    await expect(readWebhookBody(streamed(["{\"a\":", "1}"]), 7)).resolves.toBe("{\"a\":1}");
  });

  it("stops reading a body that grows past the limit, or that declares a larger length", async () => {
    await expect(readWebhookBody(streamed(["12345", "678"]), 7)).resolves.toBeUndefined();
    const declared = new Request("https://multibox.test/api/github/webhook", {
      method: "POST",
      body: "small",
      headers: { "content-length": "8" },
    });
    await expect(readWebhookBody(declared, 7)).resolves.toBeUndefined();
  });
});

describe("verifyGithubWebhookSignature", () => {
  const body = JSON.stringify({ hello: "world" });

  it("accepts GitHub's HMAC-SHA256 signature of the raw body", async () => {
    expect(await verifyGithubWebhookSignature("secret", body, sign("secret", body))).toBe(true);
  });

  it("rejects missing, malformed, wrong-secret and tampered signatures", async () => {
    expect(await verifyGithubWebhookSignature("secret", body, null)).toBe(false);
    expect(await verifyGithubWebhookSignature("secret", body, "sha1=abc")).toBe(false);
    expect(await verifyGithubWebhookSignature("secret", body, "sha256=zz")).toBe(false);
    expect(await verifyGithubWebhookSignature("secret", body, sign("other", body))).toBe(false);
    expect(await verifyGithubWebhookSignature("secret", `${body} `, sign("secret", body))).toBe(false);
  });
});

describe("githubWebhookTargets", () => {
  const targets = (event: string, payload: object) => githubWebhookTargets(event, JSON.stringify({ repository, ...payload })).pullRequests;

  it("maps completed check suites and failed check runs to their pull requests", () => {
    expect(targets("check_suite", { action: "completed", check_suite: { pull_requests: [{ number: 7 }, { number: 7 }] } }))
      .toEqual([{ repository: "acme/app", number: 7 }]);
    expect(targets("check_run", { action: "completed", check_run: { conclusion: "failure", pull_requests: [{ number: 7 }] } }))
      .toEqual([{ repository: "acme/app", number: 7 }]);
    expect(targets("check_run", { action: "completed", check_run: { conclusion: "success", pull_requests: [{ number: 7 }] } }))
      .toEqual([]);
  });

  it("reports a pull request that closed without merging or reopened", () => {
    const change = (action: string, merged_at: string | null = null) =>
      githubWebhookTargets("pull_request", JSON.stringify({ repository, action, pull_request: { number: 7, merged_at, head: { sha: "a" } } })).stateChange;
    expect(change("closed")).toEqual({ repository: "acme/app", number: 7, state: "closed", headSha: "a" });
    expect(change("reopened")).toEqual({ repository: "acme/app", number: 7, state: "open" });
    expect(change("closed", "2026-01-01T00:00:00Z")).toBeUndefined();
    expect(change("synchronize")).toBeUndefined();
  });

  it("maps a branch push to that base branch so PRs into it are checked for new conflicts", () => {
    const pushed = (payload: object) => githubWebhookTargets("push", JSON.stringify({ repository, ...payload })).baseBranches;
    expect(pushed({ ref: "refs/heads/release/1.0" })).toEqual([{ repository: "acme/app", branch: "release/1.0" }]);
    expect(pushed({ ref: "refs/heads/main", deleted: true })).toEqual([]);
    expect(pushed({ ref: "refs/tags/v1" })).toEqual([]);
  });

  it("reports a merge with its head commit, and nothing for a pull request closed unmerged", () => {
    const merged = (payload: object) => githubWebhookTargets("pull_request", JSON.stringify({ repository, ...payload })).merged;
    const pullRequest = { number: 7, merged_at: "2026-12-16T10:00:00Z", head: { sha: "abc" } };
    expect(merged({ action: "closed", pull_request: pullRequest }))
      .toEqual({ repository: "acme/app", number: 7, headSha: "abc", mergedAt: Date.parse("2026-12-16T10:00:00Z") });
    expect(merged({ action: "closed", pull_request: { ...pullRequest, merged_at: null } })).toBeUndefined();
    expect(merged({ action: "edited", pull_request: pullRequest })).toBeUndefined();
  });
});
