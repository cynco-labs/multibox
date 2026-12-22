# ADR 0007: Mobile and Web UI Architecture and Security Gates

**Status:** Accepted

## Decisions

- Mobile keychain writes run behind a 1-permit semaphore and are uninterruptible, because native iOS Keychain and Android Keystore writes cannot be cancelled (`apps/mobile/src/auth/Session.ts`).
- A failed keychain write during token refresh only warns, because the refreshed session is already live in memory.
- Concurrent token refreshes share one `Deferred`, so one caller's unmount cannot abort a refresh the others are waiting on.
- Mobile pins `expo/fetch` for the HTTP client, because React Native's own `fetch` buffers SSE streams (`apps/mobile/src/runtime.tsx`).
- Links in agent messages open behind a confirm alert that shows the raw URL, because agent text can carry lookalike hosts (`confirmOpenExternalUrl`).
- `TerminalScreen` checks the `RNCWebViewModule` TurboModule before requiring `react-native-webview` and falls back to the system browser, because an older dev-client binary can lack the native module.
- The composer renders one tree for its collapsed and expanded states, so React never unmounts the `TextInput` and dismisses the keyboard.
- `MenuSheet` is an in-place overlay, not a `Modal`, because a `Modal` steals focus and dismisses the keyboard.
- `ComposerToolbarScroller` has no `experimental_backgroundImage` edge fades, because React Native 0.85 smears them in dark mode.
- `Shimmer` animates per-glyph opacity on the native driver, because React Native has no `background-clip: text`.
- `ThreadScreen` keeps a locally started stream attached through `activeStreamRunIdRef`, bridging the gap between the POST and Convex catching up.
- `useThreadGit` runs git workflows on the app runtime, not a component-scoped mutation, because the commit sheet dismisses as soon as the user submits.
- Deleting the active project navigates straight to a sibling project, so `WorkspaceShell` stays mounted.
- `landing.css` paints `html` and `body` with the page color, so rubber-band overscroll matches the page.
- A thread's finished, failed and needs-you alerts are written once in `raiseAlert`; browser notifications, mobile push and the unread mark all read that (`packages/backend/convex/lib/alerts.ts`). Turns that Kael starts itself, and a run with a queued message after it, raise no finished alert.
- Browser and mobile notifications are off until the user turns them on in Settings, because the permission prompt can be shown only once.
- Web drafts stay in this browser's local storage, without images, and are cleared at sign-out (`apps/web/src/lib/composer-drafts.ts`).
