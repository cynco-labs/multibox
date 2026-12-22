# Kael

Kael is a bring-your-own-key cloud coding agent platform with web and mobile clients. Kael's own model loop runs each turn in a Trigger.dev worker and calls its tools in that thread's own VM, on Boat, or on Sail, BoxCompute or Bruny with the user's own key ([ADR 0015](docs/adr/0015-sail-sandboxes.md), [ADR 0016](docs/adr/0016-boxcompute-and-bruny-sandboxes.md)); a thread can instead run Claude Code, Codex, OpenCode or Grok Build inside the VM through a model proxy that keeps the key out of it, or Amp, which signs in there itself ([ADR 0019](docs/adr/0019-command-line-agents.md)). Convex holds the live read model. The web app is a Cloudflare Worker, so server code must run on Workers ([ADR 0013](docs/adr/0013-web-on-cloudflare-workers.md)).

Work is done when `pnpm check` (lint, types, comment ban, import boundaries) and `pnpm test` pass.

## Naming

Kael was called Multibox until December 2026 ([kael.computer](https://kael.computer)). Names that existing data, deployments or installed apps depend on still say `multibox`: Trigger.dev task ids, `MULTIBOX_*` environment variables, storage keys, sandbox labels, `.multibox/` paths, the mobile bundle id and URL scheme, and `providerMetadata.multibox`. Rename those only with a migration. Read [BRAND_LEXICON.md](BRAND_LEXICON.md) before naming anything a user sees: CLI commands, SDK methods, config keys, UI strings, docs or error messages. Use its terms with its meanings, pair each with its plain meaning in help and errors, and follow its rules for renaming code identifiers and persisted names.

## Pull requests

- Open a pull request only when the developer asks for one.
- Title: a conventional commit in plain language, e.g. `fix(web): new threads no longer spike CPU`.
- Body: the problem in a sentence or two, then the fix. End with the model and harness that did the work.
- UI changes carry before/after images; motion or timing carries a short video. Upload them to GitHub.
- One concern per pull request. If the description says "also", split it.
- Plans, research notes, and agent scratch stay outside the worktree; the merged pull request is the record.

## Vendored repositories

`pnpm install` clones read-only copies of libraries this project uses into `repos/` (gitignored), pinned to the installed version. Application code still imports from the installed packages.

- Before writing Effect code, read `repos/effect/LLMS.md`, then check `repos/effect/` for idiomatic usage, tests, and API design. Treat it as the source of truth over memory or web search.
- Do not edit or import anything under `repos/` unless asked.
- If `repos/effect` is missing or stale, run `pnpm vendor-repos`.
