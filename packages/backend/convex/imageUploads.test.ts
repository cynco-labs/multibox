import { describe, expect, it } from "vite-plus/test";

import { syncMetadata } from "./imageUploads";
import { fakeDb, handlerOf } from "./lib/fakeDb.test-helper";

const sync = handlerOf(syncMetadata);

function context(subject: string, seed: Parameters<typeof fakeDb>[0] = {}) {
  const { db, rows } = fakeDb(seed);
  const ctx = {
    db,
    auth: { getUserIdentity: async () => ({ subject }) },
    scheduler: { runAfter: async () => undefined },
  };
  return { ctx, rows };
}

describe("imageUploads.syncMetadata", () => {
  it("records the uploader of a key that generateUploadUrl issued", async () => {
    const { ctx, rows } = context("owner");
    await sync(ctx, { key: "0f8fad5b-d9cb-469f-a165-70867728950e" });
    expect(rows("uploadedImages")).toMatchObject([{ authorId: "owner", key: "0f8fad5b-d9cb-469f-a165-70867728950e" }]);
  });

  it("refuses to claim Drive, assistant output or any other key that upload URLs never issue", async () => {
    const { ctx, rows } = context("intruder");
    for (const key of ["drive/owner/0f8fad5b-d9cb-469f-a165-70867728950e", "assistant-message-parts/owner/t1/m1/0", "wallpapers/owner"]) {
      await expect(sync(ctx, { key })).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    }
    expect(rows("uploadedImages")).toEqual([]);
  });

  it("refuses a key another user already uploaded", async () => {
    const key = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const { ctx } = context("intruder", { uploadedImages: [{ authorId: "owner", key, bucket: "b", createdAt: 1, updatedAt: 1 }] });
    await expect(sync(ctx, { key })).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
  });
});
