import { describe, expect, it, vi } from "vite-plus/test";

const deleted = vi.hoisted(() => [] as string[]);
vi.mock("./lib/r2", async (importOriginal) => {
  const { Effect } = await import("effect");
  return {
    ...await importOriginal<typeof import("./lib/r2")>(),
    deleteR2Objects: (keys: ReadonlyArray<string>) => Effect.sync(() => {
      deleted.push(...keys);
    }),
  };
});

import { MAX_ATTACHMENT_BYTES } from "@multibox/shared/prompt-file-part";

import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";
import { UPLOAD_SETTLE_MS } from "./lib/uploads";
import { collectInternal, settleInternal } from "./uploads";

const settle = handlerOf(settleInternal);
const collect = handlerOf(collectInternal);

const MB = 1024 * 1024;

describe("settling issued uploads", () => {
  const seeded = () => fakeDb({
    issuedUploads: [
      { authorId: "owner", kind: "drive", key: "drive/owner/abandoned", createdAt: 0 },
      { authorId: "owner", kind: "drive", key: "drive/owner/kept", createdAt: 0 },
      { authorId: "owner", kind: "drive", key: "drive/owner/swapped", createdAt: 0 },
      { authorId: "owner", kind: "drive", key: "drive/owner/history", createdAt: 0 },
      { authorId: "owner", kind: "image", key: "unclaimed", createdAt: 0 },
      { authorId: "owner", kind: "image", key: "photo", createdAt: 0 },
      { authorId: "owner", kind: "image", key: "huge", createdAt: 0 },
    ],
    driveFiles: [
      { authorId: "owner", drive: "personal", path: "a.md", r2Key: "drive/owner/kept", sizeBytes: 10 },
      { authorId: "owner", drive: "personal", path: "b.md", r2Key: "drive/owner/swapped", sizeBytes: 10 },
    ],
    driveVersions: [
      { authorId: "owner", drive: "personal", path: "b.md", action: "created", r2Key: "drive/owner/swapped", sizeBytes: 10, createdAt: 0 },
      { authorId: "owner", drive: "personal", path: "c.md", action: "deleted", r2Key: "drive/owner/history", sizeBytes: 10, createdAt: 0 },
    ],
    uploadedImages: [
      { authorId: "owner", key: "photo", bucket: "b", createdAt: 0, updatedAt: 0 },
      { authorId: "owner", key: "huge", bucket: "b", createdAt: 0, updatedAt: 0 },
    ],
  });

  it("deletes objects nothing kept, and objects larger than what was accepted for them", async () => {
    const { db, rows } = seeded();
    const ids = new Map(rows("issuedUploads").map((row) => [row.key, row._id]));
    const sizes: Record<string, number | null> = {
      "drive/owner/abandoned": 5,
      "drive/owner/kept": 10,
      "drive/owner/swapped": 30 * MB,
      "drive/owner/history": null,
      unclaimed: 1,
      photo: MAX_ATTACHMENT_BYTES,
      huge: MAX_ATTACHMENT_BYTES + 1,
    };
    deleted.length = 0;
    await settle({ db } as never, { uploads: Object.entries(sizes).map(([key, size]) => ({ id: ids.get(key), size })) } as never);

    expect(deleted.sort()).toEqual(["drive/owner/abandoned", "drive/owner/swapped", "huge", "unclaimed"]);
    expect(rows("issuedUploads")).toEqual([]);
    expect(rows("driveFiles").map((row) => row.path)).toEqual(["a.md"]);
    expect(rows("driveVersions").map((row) => row.path)).toEqual(["c.md"]);
    expect(rows("uploadedImages").map((row) => row.key)).toEqual(["photo"]);
  });
});

describe("collecting uploads", () => {
  it("reads each settled object's real size from R2 and counts a missing object as no size", async () => {
    const calls: Array<{ kind: string; args: Record<string, unknown> }> = [];
    const settled = [
      { _id: "u1", authorId: "owner", kind: "drive", key: "drive/owner/present", createdAt: 0 },
      { _id: "u2", authorId: "owner", kind: "image", key: "gone", createdAt: 0 },
    ];
    const ctx = {
      runQuery: async (_ref: unknown, args: Record<string, unknown>) => {
        calls.push({ kind: "query", args });
        if ("before" in args) return settled;
        return args.key === "drive/owner/present" ? { key: args.key, size: 42 } : null;
      },
      runAction: async (_ref: unknown, args: Record<string, unknown>) => {
        if (args.key === "gone") throw new Error("NotFound");
        return null;
      },
      runMutation: async (_ref: unknown, args: Record<string, unknown>) => {
        calls.push({ kind: "mutation", args });
        return null;
      },
      scheduler: { runAfter: async () => null },
    };
    const started = Date.now();
    await collect(ctx as never, {});

    const before = calls[0]?.args.before;
    expect(typeof before === "number" && before >= started - UPLOAD_SETTLE_MS).toBe(true);
    expect(calls.at(-1)).toEqual({ kind: "mutation", args: { uploads: [{ id: "u1", size: 42 }, { id: "u2", size: null }] } });
  });
});
