# ADR 0006: Convex / Effect Runtimes

**Status:** Accepted

## Decisions

- Credential layers (`BoatApi`, `WorkOSClient`) build lazily, so the app boots without every provider configured.
- `cachedUntilFailure` evicts cached failures, so a transient Vault error does not poison later runs (`apps/web/src/lib/workos-vault-store.ts`).
- `TrimmedText` bounds both encoded and decoded sides, so JSON Schema advertises the constraint (`packages/agent/src/internal/schema.ts`).
- Message search reads `messageTexts`, a bounded copy of each message's text, because `messages` holds whole parts and long ones live in R2. `messages:backfillTextsInternal` fills it for messages saved before the table existed (`packages/backend/convex/lib/messageTexts.ts`).
