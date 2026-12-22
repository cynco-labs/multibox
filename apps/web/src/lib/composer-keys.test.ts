import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_USER_PREFERENCES, userPreferencesFrom } from "@kael/backend/convex/lib/userPreferences";

import { composerEnterAction, type ComposerKeyBehaviors, midRunPlaceholder } from "./composer-keys";

const defaults: ComposerKeyBehaviors = { enterBehavior: "queue", modEnterBehavior: "interrupt", altEnterBehavior: "queue" };

function key(overrides: Partial<KeyboardEvent> = {}) {
  return { key: "Enter", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, ...overrides };
}

describe("composerEnterAction", () => {
  it("ignores Shift+Enter, IME composition, and other keys", () => {
    expect(composerEnterAction(key({ shiftKey: true }), defaults, true)).toBeUndefined();
    expect(composerEnterAction(key({ isComposing: true }), defaults, true)).toBeUndefined();
    expect(composerEnterAction(key({ key: "a" }), defaults, true)).toBeUndefined();
  });

  it("steers a running agent on Enter for people who never chose, and keeps what others chose", () => {
    expect(composerEnterAction(key(), DEFAULT_USER_PREFERENCES, true)).toBe("steer");
    expect(composerEnterAction(key(), DEFAULT_USER_PREFERENCES, false)).toBe("queue");
    expect(composerEnterAction(key({ altKey: true }), DEFAULT_USER_PREFERENCES, true)).toBe("queue");
    expect(composerEnterAction(key(), userPreferencesFrom({ enterBehavior: "queue" }), true)).toBe("queue");
    expect(midRunPlaceholder(DEFAULT_USER_PREFERENCES)).toBe("Steer the agent · Ctrl/⌘+Enter to interrupt · Alt/⌥+Enter to queue");
  });
});
