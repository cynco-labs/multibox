# ADR 0017: E2B, Daytona and Freestyle Sandboxes on One Shared Backend

**Status:** Accepted. Extends ADR 0016 with three providers and replaces its hand-written Bruny backend.

## Decisions

- One registry, `packages/shared/src/sandbox-backends.ts`, holds everything Kael says about a provider: label, id prefix, features, key page, key hint and billing message. The Convex validators, key checks, settings, picker and error messages read it. Adding a provider means one registry entry, one key check, one logo and one backend file.
- Providers the Sandbox SDK supports share `sdkBackend` (`packages/agent/src/sandbox/sdk-backend.ts`). A provider file supplies only what differs: how to read its state without waking it, how to wake it, how to keep it awake, and which optional features it has. Bruny now uses it too.
- Agent files live under `/home/user` on every provider. Daytona and Freestyle don't have that folder, so Kael creates it when it creates the machine and deletes the machine if that fails.
- A terminal on E2B or Daytona runs ttyd on the machine's loopback interface and opens through Kael's own relay, never a public link. The browser holds a 60-second ticket; only the web Worker sees the provider's access token or signed link.

## Providers

| | E2B | Daytona | Freestyle |
|---|---|---|---|
| Machine | `kael` template, 4 vCPU and 8 GB | `daytona-medium`, 2 vCPU and 4 GB | `freestyle/ubuntu`, 4 vCPU and 8 GB |
| When idle | Pauses after 5 minutes with its memory | Stops after 5 minutes, keeps its disk | Pauses after 10 minutes with its memory |
| Kept awake by | Extending the timeout | `last-activity` | A no-op command |
| Terminal | Relayed | Relayed | None |
| Snapshots | Yes | Yes | Yes |

- **E2B.** Saving a key starts a background build of a template named `kael` in the user's project, because E2B's own `base` template has 512 MB of memory. Until it exists, machines start from `base`. Ports need the machine's private traffic token.
- **Daytona.** The key must be able to write and delete sandboxes and snapshots; Kael names the missing permissions when it is saved.
- **Freestyle.** Its API ends a command after 5 minutes, so longer timeouts are capped at 290 seconds. Idle time is counted from network traffic, which is why `keepAlive` sends a command.
- A project keeps one setup snapshot per provider, so a thread on one provider never replaces the snapshot another boots from.
- None of them fork a running machine in Kael. A side thread starts on a fresh machine, or from the project's setup snapshot.

Vercel Sandbox was left out because it needs a token, team and project rather than one key. Modal was left out because its machines can't be paused.

## Not verified live yet

These backends are covered by unit tests against the providers' documented replies. `api-key-backends.live.test.ts` runs commands, files, a stop and restart, and deletion against a real account when `E2B_API_KEY`, `DAYTONA_API_KEY` or `FREESTYLE_API_KEY` is set. It has not run for these three.
