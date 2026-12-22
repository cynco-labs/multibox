import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./rateLimits", () => import("./rateLimits.test-helper"));

import { backfillTextsInternal, createTurn } from "../messages";
import { searchForSidebar } from "../threads";
import { fakeDb, handlerOf } from "./fakeDb.test-helper";
import { matchExcerpt } from "./messageTexts";

const thread = (threadId: string, fields: Record<string, unknown> = {}) =>
  ({ threadId, projectId: "p1", authorId: "owner", title: `Thread ${threadId}`, updatedAt: 1, createdAt: 1, ...fields });

const message = (threadId: string, messageId: string, text: string, fields: Record<string, unknown> = {}) =>
  ({ threadId, projectId: "p1", authorId: "owner", messageId, role: "user", parts: [{ type: "text", text }], ...fields });

function context(seed: Record<string, Array<Record<string, unknown>>>) {
  const { db, rows } = fakeDb({ projects: [{ projectId: "p1", authorId: "owner" }], ...seed });
  return { rows, ctx: { db, auth: { getUserIdentity: async () => ({ subject: "owner" }) }, scheduler: { runAfter: async () => undefined } } };
}

const search = async (ctx: unknown, text: string) =>
  (await handlerOf(searchForSidebar)(ctx, { search: text }) as Array<{ threadId: string; match?: string }>)
    .map(({ threadId, match }) => ({ threadId, match }));

describe("message search", () => {
  it("finds a thread by what was said in it, after threads whose title matches", async () => {
    const { ctx } = context({ threads: [thread("t1"), thread("t2", { title: "Webhook retries" })] });
    await handlerOf(createTurn)(ctx, {
      projectId: "p1", threadId: "t1", assistantMessageId: "a1",
      userMessage: { messageId: "u1", parts: [{ type: "text", text: "Why does the webhook time out?" }] },
    });
    expect(await search(ctx, "webhook")).toEqual([
      { threadId: "t2", match: undefined },
      { threadId: "t1", match: "Why does the webhook time out?" },
    ]);
  });

  it("indexes older messages, but not reports the app wrote or copies in forks", async () => {
    const { ctx, rows } = context({
      threads: [thread("t1"), thread("side", { parentThreadId: "t1" })],
      messages: [
        message("t1", "u1", "Rotate the signing key"),
        message("t1", "report", "Crew signing report", { metadata: { pilot: { kind: "crew_report", reports: [] } } }),
        message("t1", "copy", "Rotate the signing key", { role: "assistant", partsOwner: { threadId: "t0", messageId: "a0" } }),
        message("side", "s1", "Signing in a side thread"),
      ],
    });
    await handlerOf(backfillTextsInternal)(ctx, {});
    await handlerOf(backfillTextsInternal)(ctx, {});
    expect(rows("messageTexts").map((row) => row.messageId)).toEqual(["u1", "s1"]);
    expect(await search(ctx, "signing")).toEqual([{ threadId: "t1", match: "Rotate the signing key" }]);
  });

  it("keeps the full text of a long reply when the backfill reads only its stored tail", async () => {
    const { ctx, rows } = context({
      threads: [thread("t1")],
      messages: [message("t1", "a1", "the tail", { role: "assistant" })],
      messageTexts: [{ threadId: "t1", projectId: "p1", authorId: "owner", messageId: "a1", text: "the start and the tail" }],
    });
    await handlerOf(backfillTextsInternal)(ctx, {});
    expect(rows("messageTexts").map((row) => row.text)).toEqual(["the start and the tail"]);
  });

  it("cuts an excerpt around the match and needs every word", () => {
    const text = `${"word ".repeat(40)}the flaky login test ${"tail ".repeat(60)}`;
    const excerpt = matchExcerpt(text, "Flaky LOGIN")!;
    expect(excerpt).toMatch(/^….*flaky login test.*…$/);
    expect(excerpt.length).toBeLessThanOrEqual(122);
    expect(matchExcerpt(text, "flaky logout")).toBeUndefined();
  });
});
