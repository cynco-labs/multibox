import { cutText } from "@kael/shared/message-text";
import { Effect } from "effect";

import { dbRead, dbWrite } from "./functions";

const MAX_MATCHED_MESSAGES = 60;
const MATCH_LEAD_CHARS = 30;
const MATCH_CHARS = 120;

type MessageKey = { threadId: string; projectId: string; authorId: string; messageId: string };

export const indexedText = (message: Pick<MessageKey, "threadId" | "messageId">) => dbRead((db) => db
  .query("messageTexts")
  .withIndex("by_thread_message", (q) => q.eq("threadId", message.threadId).eq("messageId", message.messageId))
  .first());

export const indexMessageText = Effect.fnUntraced(function* (message: MessageKey, text: string) {
  const indexed = yield* indexedText(message);
  if (!text || indexed?.text === text) return;
  const { threadId, projectId, authorId, messageId } = message;
  yield* dbWrite(async (db) => {
    if (indexed) await db.patch(indexed._id, { text });
    else await db.insert("messageTexts", { threadId, projectId, authorId, messageId, text });
  });
});

export function matchExcerpt(text: string, search: string) {
  const terms = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const flat = text.replace(/\s+/g, " ").trim();
  const searchable = flat.toLocaleLowerCase();
  if (terms.length === 0 || !terms.every((term) => searchable.includes(term))) return undefined;
  const phrase = searchable.indexOf(terms.join(" "));
  const at = phrase >= 0 ? phrase : searchable.indexOf(terms[0]!);
  const start = at <= MATCH_LEAD_CHARS ? 0 : flat.lastIndexOf(" ", at - MATCH_LEAD_CHARS) + 1;
  const excerpt = cutText(flat.slice(start), MATCH_CHARS).trim();
  return `${start > 0 ? "…" : ""}${excerpt}${start + MATCH_CHARS < flat.length ? "…" : ""}`;
}

export const matchingMessages = Effect.fnUntraced(function* (authorId: string, search: string) {
  const messages = yield* dbRead((db) => db
    .query("messageTexts")
    .withSearchIndex("search_text", (q) => q.search("text", search).eq("authorId", authorId))
    .take(MAX_MATCHED_MESSAGES));
  const matches = new Map<string, string>();
  for (const message of messages) {
    const match = matches.has(message.threadId) ? undefined : matchExcerpt(message.text, search);
    if (match) matches.set(message.threadId, match);
  }
  return matches;
});
