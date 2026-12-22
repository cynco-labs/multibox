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
- A follow-up can steer the running turn: `queuedPrompts` marks it, and Kael's loop takes it at the next step boundary, or when the model would end its turn (`packages/agent/src/harness/loop.ts`). It is the default for Enter. What the agent has not taken when the turn ends stays in the queue and is sent as the next turn, so nothing is lost. A turn the user stopped takes nothing.
- A steer message is stored as a `data-steer` part inside the running reply, not as a message row of its own. The reply's parts are the ordered record that the transcript, the live stream, a replacement worker, summaries and the next turn's history are all rebuilt from, so its place is right in each of them. Clients split the reply around it to show a user message (`packages/shared/src/steer.ts`).
- The save that adds the part deletes the queued row in the same transaction, before the model sees the message (`patchAssistantInternal`). It saves nothing if the user took the message back first. When the worker cannot tell whether that save arrived, it delivers the message anyway, and the next save removes the row.
- Command-line agents own their loop, so a steer message waits for the turn to end there, and the composer says so.
- `ask_user` ends the turn in the loop itself, not by instruction, so a model cannot keep working past its own question (`finishAfter` in `packages/agent/src/harness/loop.ts`). The question is state on the thread, and the answer is an ordinary user message that quotes it, so a client that does not know the card can still answer by typing (`packages/backend/convex/inputRequests.ts`).
- Any message from the user closes the open question in `createTurn`. Automatic turns leave it open, and the `needs_you` alert is raised only at the end of the turn that asked, so later automatic turns do not repeat it.
- An open question keeps its thread out of the settled list, whatever its age, until the user answers, dismisses it or settles the thread. The sidebar finds old ones through their own index, because it otherwise reads only recent threads.
- Subagents and crew threads do not get `ask_user`: they ask the agent that started them, which reads their final message. Command-line agents run their own tools and do not get it either.
