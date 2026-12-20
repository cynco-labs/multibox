import { Context, Effect, Layer, Option, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";

const DRAFT_PREFIX = "multibox.mobile.composer-draft:";
const VIEWED_DIFFS_PREFIX = "multibox.mobile.viewed-diffs:";
const INITIAL_SUBMIT_PREFIX = "multibox.mobile.initial-submit:";

const draftKey = (threadId: string) => `${DRAFT_PREFIX}${threadId}`;
const viewedDiffsKey = (threadId: string) => `${VIEWED_DIFFS_PREFIX}${threadId}`;
const initialSubmitKey = (threadId: string) => `${INITIAL_SUBMIT_PREFIX}${threadId}`;

const ViewedDiffs = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeViewedDiffs = Schema.decodeUnknownOption(ViewedDiffs);
const encodeViewedDiffs = Schema.encodeSync(ViewedDiffs);

export class ThreadStorage extends Context.Service<ThreadStorage, {
  draft(threadId: string): Effect.Effect<Option.Option<string>, KeyValueStore.KeyValueStoreError>;
  saveDraft(threadId: string, text: string): Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  viewedDiffs(threadId: string): Effect.Effect<ReadonlySet<string>, KeyValueStore.KeyValueStoreError>;
  saveViewedDiffs(threadId: string, entryIds: ReadonlySet<string>): Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  claimInitialSubmit(threadId: string): Effect.Effect<boolean>;
  clear(threadId: string): Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  readonly clearAll: Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
}>()("@multibox/mobile/storage/ThreadStorage") {
  static readonly layer = Layer.effect(ThreadStorage, Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;

    return ThreadStorage.of({
      draft: (threadId) => store.get(draftKey(threadId)).pipe(Effect.map(Option.fromUndefinedOr)),
      saveDraft: (threadId, text) =>
        text.trim() ? store.set(draftKey(threadId), text) : store.remove(draftKey(threadId)),
      viewedDiffs: (threadId) =>
        store.get(viewedDiffsKey(threadId)).pipe(Effect.map((stored) =>
          new Set(stored === undefined ? [] : Option.getOrElse(decodeViewedDiffs(stored), () => [])))),
      saveViewedDiffs: (threadId, entryIds) => store.set(viewedDiffsKey(threadId), encodeViewedDiffs([...entryIds])),
      claimInitialSubmit: Effect.fn("ThreadStorage.claimInitialSubmit")(function* (threadId: string) {
        const key = initialSubmitKey(threadId);
        if ((yield* store.get(key)) === "submitted") return false;
        yield* store.set(key, "submitted");
        return true;
      }, Effect.orElseSucceed(() => true)),
      clear: (threadId) =>
        Effect.forEach(
          [draftKey(threadId), viewedDiffsKey(threadId), initialSubmitKey(threadId)],
          (key) => store.remove(key),
          { concurrency: "unbounded", discard: true },
        ),
      clearAll: Effect.forEach(
        [DRAFT_PREFIX, VIEWED_DIFFS_PREFIX, INITIAL_SUBMIT_PREFIX],
        (prefix) => store.clearPrefix(prefix),
        { concurrency: "unbounded", discard: true },
      ),
    });
  }));
}
