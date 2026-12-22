import { Context, Effect, Layer, Option, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";

import { ThemePreference } from "../theme";

const THEME_KEY = "multibox.mobile.theme-preference";
const DIFF_WRAP_KEY = "multibox.mobile.diff-wrap";
const PUSH_TOKEN_KEY = "multibox.mobile.push-token";

const decodeThemePreference = Schema.decodeUnknownOption(ThemePreference);

export class Preferences extends Context.Service<Preferences, {
  readonly themePreference: Effect.Effect<Option.Option<ThemePreference>, KeyValueStore.KeyValueStoreError>;
  setThemePreference(preference: ThemePreference): Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  readonly diffWrap: Effect.Effect<boolean, KeyValueStore.KeyValueStoreError>;
  setDiffWrap(wrap: boolean): Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  readonly pushToken: Effect.Effect<Option.Option<string>, KeyValueStore.KeyValueStoreError>;
  setPushToken(token: string | null): Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
}>()("@kael/mobile/storage/Preferences") {
  static readonly layer = Layer.effect(Preferences, Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    return Preferences.of({
      themePreference: store.get(THEME_KEY).pipe(Effect.map(decodeThemePreference)),
      setThemePreference: (preference) => store.set(THEME_KEY, preference),
      diffWrap: store.get(DIFF_WRAP_KEY).pipe(Effect.map((stored) => stored === "1")),
      setDiffWrap: (wrap) => store.set(DIFF_WRAP_KEY, wrap ? "1" : "0"),
      pushToken: store.get(PUSH_TOKEN_KEY).pipe(Effect.map(Option.fromUndefinedOr)),
      setPushToken: (token) => token ? store.set(PUSH_TOKEN_KEY, token) : store.remove(PUSH_TOKEN_KEY),
    });
  }));
}
