/// <reference types="vite-plus/client" />
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { api, internal } from "./_generated/api";
import { runMutationHandler } from "./lib/functions";
import { consumeRateLimit, RATE_LIMITS, resetUserRateLimits } from "./lib/rateLimits";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.*s", "!./**/*.*.*s"]);

const start = new Date("2026-01-01T00:00:00Z").getTime();
const threadBurst = RATE_LIMITS.threadCreate.capacity;
const threadRefillMs = RATE_LIMITS.threadCreate.period / RATE_LIMITS.threadCreate.rate;

function setup() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  return t;
}

async function seedProject(t: ReturnType<typeof setup>, authorId: string) {
  const projectId = `project-${authorId}`;
  await t.run((ctx) => ctx.db.insert("projects", {
    projectId,
    authorId,
    githubUrl: "https://github.com/acme/app",
    cloneUrl: "https://github.com/acme/app.git",
    repoFullName: "acme/app",
    repoOwner: "acme",
    repoName: "app",
    defaultBranch: "main",
    sandboxCacheKey: "cache",
    createdAt: start,
    updatedAt: start,
  }));
  return projectId;
}

const limited = (limit: string) => ({ data: { code: "RATE_LIMITED", limit, retryAfterMs: expect.any(Number), message: expect.stringContaining("Try again in") } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("thread creation limit", () => {
  it("allows the burst, refuses the next thread, and refills over time", async () => {
    const t = setup();
    const projectId = await seedProject(t, "owner");
    const owner = t.withIdentity({ subject: "owner" });

    for (let index = 0; index < threadBurst; index++) {
      await owner.mutation(api.threads.create, { projectId });
    }
    await expect(owner.mutation(api.threads.create, { projectId })).rejects.toMatchObject(limited("threadCreate"));
    expect(await t.run((ctx) => ctx.db.query("threads").collect())).toHaveLength(threadBurst);

    vi.setSystemTime(start + threadRefillMs);
    await owner.mutation(api.threads.create, { projectId });
    await expect(owner.mutation(api.threads.create, { projectId })).rejects.toMatchObject(limited("threadCreate"));
  });

  it("tells the user how long to wait", async () => {
    const t = setup();
    const projectId = await seedProject(t, "owner");
    const owner = t.withIdentity({ subject: "owner" });
    for (let index = 0; index < threadBurst; index++) {
      await owner.mutation(api.threads.create, { projectId });
    }
    const refused = await owner.mutation(api.threads.create, { projectId }).then(() => undefined, (error: unknown) => error);
    expect(refused).toMatchObject({
      data: { retryAfterMs: expect.closeTo(threadRefillMs, -1), message: "Too many new threads in a short time. Try again in 30 seconds." },
    });
  });

  it("counts each user separately", async () => {
    const t = setup();
    const ownerProject = await seedProject(t, "owner");
    const otherProject = await seedProject(t, "other");
    const owner = t.withIdentity({ subject: "owner" });
    for (let index = 0; index < threadBurst; index++) {
      await owner.mutation(api.threads.create, { projectId: ownerProject });
    }
    await expect(owner.mutation(api.threads.create, { projectId: ownerProject })).rejects.toMatchObject(limited("threadCreate"));
    await t.withIdentity({ subject: "other" }).mutation(api.threads.create, { projectId: otherProject });
  });

  it("does not spend a token on a request that fails for another reason", async () => {
    const t = setup();
    await seedProject(t, "owner");
    const owner = t.withIdentity({ subject: "owner" });
    for (let index = 0; index < threadBurst + 5; index++) {
      await expect(owner.mutation(api.threads.create, { projectId: "project-missing" })).rejects.toThrow();
    }
    await owner.mutation(api.threads.create, { projectId: "project-owner" });
  });
});

describe("upload key limits", () => {
  it("counts every key in a batch and refuses a batch larger than the burst", async () => {
    const t = setup();
    const imageBurst = RATE_LIMITS.imageUpload.capacity;
    const keys = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => `${prefix}-${index}`);

    await t.mutation(internal.uploads.issueInternal, { authorId: "owner", kind: "image", keys: keys(imageBurst - 1, "a") });
    await t.mutation(internal.uploads.issueInternal, { authorId: "owner", kind: "image", keys: ["last"] });
    await expect(t.mutation(internal.uploads.issueInternal, { authorId: "owner", kind: "image", keys: ["one-more"] }))
      .rejects.toMatchObject(limited("imageUpload"));
    await expect(t.mutation(internal.uploads.issueInternal, { authorId: "owner", kind: "drive", keys: keys(RATE_LIMITS.driveUpload.capacity + 1, "d") }))
      .rejects.toMatchObject({ data: { code: "TOO_MANY_AT_ONCE" } });
    await t.mutation(internal.uploads.issueInternal, { authorId: "owner", kind: "drive", keys: ["drive/owner/file"] });
    await t.mutation(internal.uploads.issueInternal, { authorId: "other", kind: "image", keys: ["theirs"] });
    expect(await t.run((ctx) => ctx.db.query("issuedUploads").collect())).toHaveLength(imageBurst + 2);
  });
});

describe("route limits", () => {
  it("limits GitHub API calls per signed-in user", async () => {
    const t = setup();
    const owner = t.withIdentity({ subject: "owner" });
    for (let index = 0; index < RATE_LIMITS.githubApi.capacity; index++) {
      await owner.mutation(api.rateLimits.consumeRoute, { name: "githubApi" });
    }
    await expect(owner.mutation(api.rateLimits.consumeRoute, { name: "githubApi" })).rejects.toMatchObject(limited("githubApi"));
    await owner.mutation(api.rateLimits.consumeRoute, { name: "harnessConnect" });
    await owner.mutation(api.rateLimits.consumeRoute, { name: "mcpServer" });
    await t.withIdentity({ subject: "other" }).mutation(api.rateLimits.consumeRoute, { name: "githubApi" });
    await expect(t.mutation(api.rateLimits.consumeRoute, { name: "githubApi" })).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
  });

  it("limits webhook deliveries per installation, only for the web server", async () => {
    const t = setup();
    const server = t.withIdentity({ subject: MULTIBOX_SERVER_SUBJECT, issuer: MULTIBOX_SERVER_ISSUER });
    await expect(t.withIdentity({ subject: MULTIBOX_SERVER_SUBJECT }).mutation(api.rateLimits.consumeWebhook, { source: "installation:1" }))
      .rejects.toThrow();
    for (let index = 0; index < RATE_LIMITS.githubWebhook.capacity; index++) {
      await server.mutation(api.rateLimits.consumeWebhook, { source: "installation:1" });
    }
    await expect(server.mutation(api.rateLimits.consumeWebhook, { source: "installation:1" })).rejects.toMatchObject(limited("githubWebhook"));
    await server.mutation(api.rateLimits.consumeWebhook, { source: "installation:2" });
  });

  it("reports a spent agent-turn budget before the turn is prepared, without spending it", async () => {
    const t = setup();
    const owner = t.withIdentity({ subject: "owner" });
    await owner.query(api.rateLimits.checkAgentTurn, {});
    await owner.query(api.rateLimits.checkAgentTurn, {});
    await t.run((ctx) => runMutationHandler(ctx, consumeRateLimit("agentTurn", "owner", RATE_LIMITS.agentTurn.capacity)));
    await expect(owner.query(api.rateLimits.checkAgentTurn, {})).rejects.toMatchObject(limited("agentTurn"));
    await t.withIdentity({ subject: "other" }).query(api.rateLimits.checkAgentTurn, {});
  });
});

describe("resetting a user's limits", () => {
  it("restores the user's full allowance and leaves other users' counts alone", async () => {
    const t = setup();
    const owner = t.withIdentity({ subject: "owner" });
    const other = t.withIdentity({ subject: "other" });
    const spend = (key: string) => t.run((ctx) => runMutationHandler(ctx, consumeRateLimit("agentTurn", key, RATE_LIMITS.agentTurn.capacity)));
    await spend("owner");
    await spend("other");

    await t.run((ctx) => runMutationHandler(ctx, resetUserRateLimits("owner")));

    await owner.query(api.rateLimits.checkAgentTurn, {});
    await expect(other.query(api.rateLimits.checkAgentTurn, {})).rejects.toMatchObject(limited("agentTurn"));
  });
});
