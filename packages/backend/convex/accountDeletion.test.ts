import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./lib/rateLimits", () => import("./lib/rateLimits.test-helper"));

import { purgeInternal, resumeStalledInternal, start } from "./accountDeletion";
import { ACCOUNT_DELETION_STALL_MS, ACCOUNT_DELETION_SWEEP_DELAY_MS } from "./lib/accountDeletion";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { resetKeys } from "./lib/rateLimits.test-helper";
import { MULTIBOX_SERVER_ISSUER, MULTIBOX_SERVER_SUBJECT } from "./lib/serverIdentity";
import schema from "./schema";

const NOT_USER_DATA = ["boatConnectCodes", "accountDeletions", "runOutcomes"];

function accountRows(author: string) {
  const projectId = `${author}-project`;
  const threadId = `${author}-thread`;
  const owner = { authorId: author, projectId };
  return {
    projects: [{ ...owner, sandboxId: `${author}-project-machine`, setupSnapshot: { snapshotId: `${author}-snapshot` } }],
    projectEnvironments: [{ projectId, ciphertext: `${author}-project-secret` }],
    threadEnvironments: [{ projectId, threadId, ciphertext: `${author}-thread-secret` }],
    agentRunMetrics: [{ userId: author, projectId, threadId, assistantMessageId: `${author}-assistant`, role: "agent", createdAt: 1 }],
    sailAccounts: [{ authorId: author, sealedKey: `${author}-sealed`, keyHint: "abcd", orgId: "org", updatedAt: 1 }],
    sandboxKeys: [{ authorId: author, backend: "bruny", sealedKey: `${author}-sealed`, keyHint: "abcd", account: "", updatedAt: 1 }],
    boatAccounts: [{ authorId: author, tokens: { accessToken: "a", refreshToken: "r", expiresAt: 1, scope: "exec" }, updatedAt: 1 }],
    userSettings: [{ authorId: author, wallpaperKeys: [`${author}-wallpaper`], createdAt: 1, updatedAt: 1 }],
    threads: [{ ...owner, threadId, sandboxId: `${author}-thread-machine` }],
    threadPullRequests: [{ ...owner, threadId, number: 8, branch: "second" }],
    gitOperations: [{ ...owner, threadId, operationId: `${author}-operation` }],
    messages: [
      { ...owner, threadId, messageId: `${author}-user`, role: "user", parts: [] },
      { ...owner, threadId, messageId: `${author}-assistant`, role: "assistant", parts: [], partsPieces: ["p1"], partsOpenPiece: "p2" },
    ],
    messageTexts: [{ ...owner, threadId, messageId: `${author}-user`, text: "Fix it" }],
    queuedPrompts: [{ ...owner, threadId, promptId: `${author}-queued`, text: "Next", files: [], contexts: [], position: 1, createdAt: 1 }],
    automations: [{ ...owner, automationId: `${author}-automation`, name: "Triage", prompt: "Look", enabled: true }],
    automationRuns: [{ ...owner, automationId: `${author}-automation`, runId: `${author}-run`, status: "started" }],
    pushDevices: [{ authorId: author, token: `ExponentPushToken[${author}]`, updatedAt: 1 }],
    issuedUploads: [{ authorId: author, kind: "drive", key: `drive/${author}/issued`, createdAt: 1 }],
    uploadedImages: [{ authorId: author, key: `${author}-wallpaper` }, { authorId: author, key: `${author}-image` }],
    recordingArtifacts: [{ ...owner, threadId, recordingId: "recording", r2Key: `${author}-video`, status: "uploaded" }],
    driveFiles: [{ authorId: author, drive: "personal", path: "AGENTS.md", r2Key: `drive/${author}/file`, sizeBytes: 1 }],
    driveVersions: [{ authorId: author, drive: "personal", path: "AGENTS.md", action: "created", r2Key: `drive/${author}/old`, sizeBytes: 1, createdAt: 1 }],
  };
}

function ownerObjects(author: string) {
  return [
    `assistant-message-parts/${author}/${author}-thread/${author}-assistant/p1.json`,
    `assistant-message-parts/${author}/${author}-thread/${author}-assistant/p2.json`,
    `${author}-image`,
    `${author}-video`,
    `${author}-wallpaper`,
    `drive/${author}/file`,
    `drive/${author}/issued`,
    `drive/${author}/old`,
  ].sort();
}

const belongsTo = (author: string) => (row: Record<string, unknown>) =>
  row.authorId === author || row.userId === author || (typeof row.projectId === "string" && row.projectId.startsWith(`${author}-`));

type Identity = Record<string, unknown> | null;

function account(extra: Record<string, Array<Record<string, unknown>>> = {}) {
  const owner = accountRows("owner");
  const other = accountRows("other");
  const tables = new Set([...Object.keys(owner), ...Object.keys(other), ...Object.keys(extra)]);
  const { db, rows } = fakeDb(Object.fromEntries([...tables].map((table) => [table, [
    ...(owner[table as keyof typeof owner] ?? []),
    ...(other[table as keyof typeof other] ?? []),
    ...(extra[table] ?? []),
  ]])));
  const scheduled: Array<{ delay: number; args: { authorId: string; chainId: string } }> = [];
  let identity: Identity = { issuer: MULTIBOX_SERVER_ISSUER, subject: "owner" };
  const runMutation = vi.fn(async () => null);
  const ctx = {
    db,
    runMutation,
    auth: { getUserIdentity: async () => identity },
    scheduler: {
      runAfter: async (delay: number, _ref: unknown, args: { authorId: string; chainId: string }) => void scheduled.push({ delay, args }),
    },
  };
  const deletedObjects = () => [...new Set(runMutation.mock.calls.map((call: unknown[]) => (call[1] as { key: string }).key))].sort();
  const runNext = async () => {
    const next = scheduled.shift();
    if (!next) return false;
    if (next.delay > 0) vi.setSystemTime(Date.now() + next.delay);
    await handlerOf(purgeInternal)(ctx, next.args);
    return true;
  };
  const drain = async () => {
    while (await runNext());
  };
  return {
    ctx, rows, scheduled, deletedObjects, runNext, drain, tables,
    signInAs: (next: Identity) => {
      identity = next;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("deleting an account", () => {
  it("seeds every table that holds user data, so a new table cannot be missed", () => {
    const { tables } = account();
    expect([...tables].sort()).toEqual(Object.keys(schema.tables).filter((table) => !NOT_USER_DATA.includes(table)).sort());
  });

  it("clears every row and R2 object the user owns and leaves other users untouched", async () => {
    const { ctx, rows, drain, deletedObjects, tables } = account();
    const othersBefore = [...tables].map((table) => rows(table).filter(belongsTo("other")).length);

    await handlerOf(start)(ctx, {});
    await drain();

    for (const table of tables) {
      expect({ table, rows: rows(table).filter(belongsTo("owner")) }).toEqual({ table, rows: [] });
    }
    expect([...tables].map((table) => rows(table).filter(belongsTo("other")).length)).toEqual(othersBefore);
    expect(deletedObjects()).toEqual(ownerObjects("owner"));
    expect(rows("accountDeletions")).toEqual([]);
    expect(resetKeys).toContain("owner");
    expect(resetKeys).not.toContain("other");
  });

  it("waits before a final sweep and removes rows written while the first pass ran", async () => {
    const { ctx, rows, scheduled, runNext, drain } = account();

    await handlerOf(start)(ctx, {});
    while (scheduled[0]?.delay === 0) await runNext();
    expect(scheduled).toEqual([expect.objectContaining({ delay: ACCOUNT_DELETION_SWEEP_DELAY_MS })]);
    expect(rows("accountDeletions")).toHaveLength(1);

    await ctx.db.insert("projects", { authorId: "owner", projectId: "owner-late" });
    await drain();

    expect(rows("projects").filter(belongsTo("owner"))).toEqual([]);
    expect(rows("accountDeletions")).toEqual([]);
  });

  it("is idempotent: starting again during or after a deletion changes nothing for other users", async () => {
    const { ctx, rows, scheduled, drain, tables } = account();
    const othersBefore = [...tables].map((table) => rows(table).filter(belongsTo("other")).length);

    await handlerOf(start)(ctx, {});
    await handlerOf(start)(ctx, {});
    expect(scheduled).toHaveLength(1);
    await drain();

    await handlerOf(start)(ctx, {});
    await drain();

    expect(rows("accountDeletions")).toEqual([]);
    expect([...tables].map((table) => rows(table).filter(belongsTo("other")).length)).toEqual(othersBefore);
  });

  it("resumes a chain that stopped halfway with a smaller batch and ignores the stale chain", async () => {
    const { ctx, rows, scheduled, runNext, drain } = account();

    await handlerOf(start)(ctx, {});
    const [deletion] = rows("accountDeletions");
    await ctx.db.patch(deletion!._id, { batchSize: 2 });
    await runNext();
    const stale = scheduled.splice(0);
    expect(rows("messages").filter(belongsTo("owner"))).toHaveLength(1);

    vi.setSystemTime(Date.now() + ACCOUNT_DELETION_STALL_MS + 1);
    await handlerOf(resumeStalledInternal)(ctx, {});
    expect(rows("accountDeletions")[0]).toMatchObject({ batchSize: 1 });

    await handlerOf(purgeInternal)(ctx, stale[0]!.args);
    expect(rows("messages").filter(belongsTo("owner"))).toHaveLength(1);

    await drain();
    expect(rows("projects").filter(belongsTo("owner"))).toEqual([]);
    expect(rows("accountDeletions")).toEqual([]);
  });

  it("deletes an assistant message with more R2 pieces than one batch can hold across several batches", async () => {
    const pieces = Array.from({ length: 7 }, (_, index) => `piece-${index}`);
    const { ctx, rows, runNext, drain, deletedObjects } = account({
      messages: [{ authorId: "owner", projectId: "owner-project", threadId: "big", messageId: "big", role: "assistant", parts: [], partsPieces: pieces }],
    });

    for (const message of rows("messages").filter((row) => row.authorId === "owner" && row.messageId !== "big")) {
      await ctx.db.delete(message._id);
    }

    await handlerOf(start)(ctx, {});
    const [deletion] = rows("accountDeletions");
    await ctx.db.patch(deletion!._id, { batchSize: 3 });
    await runNext();
    expect(ctx.runMutation).toHaveBeenCalledTimes(3);
    expect(rows("messages").find((message) => message.messageId === "big")).toMatchObject({ partsPieces: pieces.slice(3) });
    await drain();

    expect(rows("messages").filter(belongsTo("owner"))).toEqual([]);
    expect(deletedObjects()).toEqual(expect.arrayContaining(pieces.map((piece) => `assistant-message-parts/owner/big/big/${piece}.json`)));
  });

  it("can only be started by the web server acting for the signed-in user", async () => {
    const { ctx, rows, signInAs } = account();
    for (const identity of [
      null,
      { subject: "owner" },
      { issuer: "https://api.workos.com/user_management/client_test", subject: "owner", client_id: "client_test" },
      { issuer: MULTIBOX_SERVER_ISSUER, subject: MULTIBOX_SERVER_SUBJECT },
    ]) {
      signInAs(identity);
      await expect(handlerOf(start)(ctx, {})).rejects.toThrow("UNAUTHORIZED");
    }
    expect(rows("accountDeletions")).toEqual([]);

    signInAs({ issuer: MULTIBOX_SERVER_ISSUER, subject: "other" });
    await handlerOf(start)(ctx, {});
    expect(rows("accountDeletions").map((deletion) => deletion.authorId)).toEqual(["other"]);
  });
});
