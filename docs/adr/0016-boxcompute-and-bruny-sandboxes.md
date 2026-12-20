# ADR 0016: BoxCompute and Bruny Sandboxes, and Choosing a Backend

**Status:** Accepted. Extends ADR 0015: Boat, Sail, BoxCompute and Bruny all run thread machines, and the user picks which.

## Decisions

- The backend is chosen, not inferred from which keys exist. `userSettings.sandboxBackend` is the default (Boat until a first key is saved, which makes that provider the default), the new-thread environment picker can override it for one thread, and `threads.sandboxBackend` records the choice. Side threads, subagents and forks inherit their parent's backend. Removing the default provider's key falls back to Boat.
- Ids carry the backend for life: `bc:` for BoxCompute, `bruny:` for Bruny, beside `sail:` and Boat's bare ids (`packages/shared/src/sandbox-backends.ts`).
- Fork and snapshot join the desktop and ports as optional backend features. `Sandboxes` refuses them before any call when a backend leaves them out, and a thread whose parent's machine can't be forked starts on a fresh machine instead. Setup snapshots are built on the thread's backend and skipped where it can't snapshot.
- Sail, BoxCompute and Bruny keys share one store, `sandboxKeys`, sealed with AES-GCM under `MULTIBOX_ENV_SECRET` as `multibox-${backend}-api-key:`, bound to the user's id. That is Sail's old derivation, so the `sailAccounts` rows move over unchanged with `sandboxKeys:migrateSailAccounts`. Run it once after deploy; the `sailAccounts` table stays in the schema until every deployment has run it.
- Each key is checked with its provider before it is saved: Sail's `whoami`, BoxCompute's `/me` (which must grant sandbox read, create, execute and delete), and a one-item Bruny sandbox list.

## BoxCompute

- BoxCompute's native API is used, not an SDK. Its exec takes an argv and a cwd confined to `/workspace`, so every command runs as `bash -c` with `HOME=/home/user` and a `cd` into the requested directory. `/home/user` is a symlink to `/workspace/home`, created when the machine is made, so files under the agent's home are on BoxCompute's persistent disk and its file API.
- Commands run as BoxCompute operations whose output is read by offset; it is not streamed. A command runs for at most 900 seconds, BoxCompute's limit, and a longer request is capped there. stdin and scripts over 8,000 characters are written through the file API first, because an argv item is capped at 8,192 characters.
- Files outside `/workspace` are copied into a staging folder under `/workspace` with a command, then read through the file API, which only serves `/workspace`.
- Every machine lives in a BoxCompute workspace named Multibox, created on first use unless the key is scoped to one workspace already.
- BoxCompute stops an idle machine on its own and keeps its disk, but not its processes. File and exec calls count as activity, so `keepAlive` stats `/workspace`. Status reads never wake a machine.
- BoxCompute has no snapshots, no forks and no public ports in Multibox, so its machines have no desktop, terminal or previews.

## Bruny

- Bruny is driven through its E2B-compatible API at `https://app.bruny.dev/e2b-api`, with the Sandbox SDK's `e2b` adapter and the `medium-8g` template (4 vCPU, 8 GB).
- Bruny deletes a running sandbox at its timeout (24 hours at most) and never pauses API sandboxes itself. Multibox creates sandboxes without the adapter's `timeoutMs`, which would plant a hard deadline the adapter enforces later, then sets a 15-minute timeout and extends it on every `keepAlive`. A Convex cron every two minutes pauses Multibox's running Bruny machines that are within six minutes of their deadline, for every user with a Bruny key, so an idle machine is paused instead of deleted.
- Status reads use a raw `GET /sandboxes/{id}`, because the adapter's `connect` resumes a paused sandbox.
- Bruny has no snapshots or forks and no public ports in Multibox, so its machines have no desktop, terminal or previews.

## Not verified live yet

The BoxCompute and Bruny paths are covered by unit tests against recorded request shapes. `packages/agent/src/sandbox/api-key-backends.live.test.ts` runs the agent's tools, a stop and restart, and deletion against real accounts when `BOXCOMPUTE_API_KEY` or `BRUNY_API_KEY` is set; it has not run yet.
