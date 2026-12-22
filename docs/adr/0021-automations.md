# ADR 0021: Automations

**Status:** Accepted.

An automation is a saved prompt for one project with one trigger. Kael sends the prompt itself, as the automation's owner.

## Decisions

- There are three triggers: a schedule (five cron fields and a time zone, read with Effect's `Cron`), a GitHub event (a pull request opened, or a push to one branch), and a webhook with its own URL and secret.
- `automations` holds the settings and `automationRuns` holds one row for each time an automation fired. A run is `pending`, then `started` or `failed`; a firing that does not become a run is `skipped`. Failed and skipped rows always carry a reason, which Settings shows. Kael keeps the last 50 runs and the last 50 skipped rows, and counts repeated skips for the same reason in one row.
- **Exactly once.** One Convex mutation decides about a firing: it looks for the firing's key (the scheduled time, the GitHub delivery, the caller's `Idempotency-Key`), checks the limits and inserts the run. `messages.createTurn` claims the run in the transaction that creates the turn, as waits do. Trigger.dev tasks are only hints: a task delivered twice finds nothing to claim, and a sweep every minute picks up a run whose task was lost.
- A schedule that was missed, for example during an outage, runs once and then waits for its next time.
- An automation works in a new thread each time, or in one standing thread. While the standing thread is busy, one run waits for it. Later firings are recorded as skipped until that run starts, because a second run would do the same work and a queue could grow without bound. If the standing thread was deleted, the next run starts a new one.
- Each automation has a limit of 1 to 50 runs in any 24 hours, 10 by default. Failed runs and runs started by hand count. Runs also spend the owner's agent-turn and new-thread buckets ([ADR 0014](0014-rate-limits.md)).
- A run that cannot start is tried three times, two minutes apart. After three failed runs in a row the automation pauses itself and says why. Pausing, by Kael or by the user, skips the run that was waiting. "Run now" works while an automation is paused.
- An automation's message counts as the user's own prompt for the limits on waits and subagent reports, because its daily limit already bounds the total. It does not answer a question the agent asked, and message search leaves it out.

## Untrusted input

- Event and webhook text goes after the prompt, in a block marked as outside data, with the run's random ID in its tags and a code fence longer than any in the text, so its author can neither close the block nor load a remote image in the chat. It is cut at 20,000 characters. This lowers the risk of prompt injection but cannot remove it: the agent has the owner's access.
- For that reason a GitHub event runs only when the person who caused it has write access to the repository. There is no setting to turn this off. Kael also checks that the automation's owner can still push, before it stores any of the event's text.
- Kael skips an event on a branch that an automation's own thread works on, so an automation cannot start itself. A subagent on its own branch is not covered by this; the daily limit is.
- Kael stores only the SHA-256 hash of a webhook's secret, which is 32 random bytes made in the browser and shown once. The hashes are compared in constant time. An unknown automation, a wrong secret and an automation without a webhook get the same answer. A body may be 64 KB.
- The secret is accepted only in the `Authorization` header, because URLs end up in logs. A service that cannot send a header cannot call the webhook directly.

## Rejected

- `@convex-dev/crons` for schedules: a run has to start through Trigger.dev, which Convex does not call, so the sweep is needed anyway. A schedule is then one indexed time in the row.
- A Trigger.dev schedule for each automation: a second copy of the state that has to be kept in step with Convex.
- "Issue opened": the GitHub App does not subscribe to the Issues event. Add it to the App's webhook events first.
