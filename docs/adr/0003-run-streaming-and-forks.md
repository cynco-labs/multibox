# ADR 0003: Run streaming and forks

**Status:** Accepted. Turns run Kael's own harness in the worker ([ADR 0011](0011-own-harness-outside-the-vm.md)).

## Decisions

- Web and mobile read every chunk of a turn, including the first, from the indexed GET stream, so the web server never holds a request open for the length of a turn (`apps/web/src/lib/trigger-chat-transport.ts`).
- Mobile aborts its input stream in `Stream.ensuring`, because AI SDK's `readUIMessageStream` does not cancel its input on error (`apps/mobile/src/lib/agentStream.ts`).
- A user's stop is never reported as a run failure, because Trigger.dev marks a canceled run as both completed and failed and may call `onFailure` on abort (`apps/web/src/trigger/agent.ts`).
- The agent task runs with `maxAttempts: 1`, because a retry would replay chunks the client already received.
- A fork waits for a Boat snapshot that started after the fork request, because Boat snapshots a running machine only once a minute and an older snapshot misses the parent's latest writes (`packages/agent/src/sandbox/boat.ts`).
- Deleting a thread or project keeps uploaded prompt images, because they belong to the author and other threads can reference them (`packages/backend/convex/lib/cascadeDelete.ts`).
- A turn goes straight to the harness with no separate planning pass. A planner ran before every turn from 2026-11-28 to 2026-11-30 and was removed because the user waited on a second loop before any work started.
- `planningModel`, `autoPlanningModel`, and the `planner` metric role stay in the Convex validators because stored documents carry them and Convex rejects documents that do not match the schema (`packages/backend/convex/lib/projectSettings.ts`, `packages/backend/convex/lib/modelScorecard.ts`).
- A message sent during a run is stored in `queuedPrompts`, not in the client, so it is sent when the run ends even with every tab closed. `enqueue` answers `false` when the thread is idle, and the client then starts the turn itself (`packages/backend/convex/promptQueue.ts`).
- The queue is sent by its own Trigger.dev task, woken at the end of every run, because preparing a machine takes longer than the end of a run may take (`apps/web/src/trigger/prompt-queue.ts`). `createTurn` deletes the queued row in the same transaction that saves the message, so it is sent once.
- The queue waits after a failed run, and one message that cannot be sent marks every waiting message as failed, so the queue never skips ahead or runs on a broken thread. A user's stop does not hold the queue.
