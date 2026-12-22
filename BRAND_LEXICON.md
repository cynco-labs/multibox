# Kael brand lexicon

Kael ([kael.computer](https://kael.computer)) is an open-source agent orchestrator. You bind three reagents (a model, a sandbox and a set of tools) and invoke an agent from them. Any model, any sandbox, any tools: nothing in Kael assumes a vendor.

This file is the source of truth for product vocabulary. Every agent session and every contributor uses these terms, with these meanings, in the CLI, the SDK, the UI, the docs and error messages. Change a term here first, in its own pull request, before using it anywhere else.

## The rule that overrides the metaphor

The metaphor is a naming scheme, not a puzzle. A reader who has never seen this file must still know what a command does.

1. **Pair every term with its plain meaning.** The first use of a lexicon term in any `--help` text, doc page, UI screen or error message is followed by what it is in ordinary words: "Vessel (the sandbox your agent runs in)".
2. **Errors state the plain fact first.** `Vessel failed to start: Docker is not running (cannot reach /var/run/docker.sock)`, never `The vessel could not be summoned`.
3. **Never theme an industry term.** Model, sandbox, tool, MCP server, turn, prompt, branch, pull request, skill, API key, fork and diff keep their ordinary names. Skills keep the name because they follow the open Agent Skills format, and renaming them would break that.
4. **One word per concept.** No synonyms, no flourishes ("conjure", "cast", "ritual", "mana") outside this table.

## Terms

| Term | What it is | Plain form for help text | Name in the code today |
| --- | --- | --- | --- |
| **Kael** | The product, the CLI binary (`kael`) and the npm scope (`@kael/*`). | — | Kael, `@kael/*` (renamed from Multibox, `@multibox/*`) |
| **Reagent** | One of the three inputs every invocation binds: the **model**, the **sandbox** and the **tools**. Used for the set, never for one input alone ("its model", not "its first reagent"). | model, sandbox and tools | spread across project settings and thread fields |
| Model (reagent) | A provider and model id, written `provider/model`, e.g. `anthropic/claude-opus-5-5` or `ollama/llama3.1`. | model | `agentModels`, AI SDK `LanguageModel` |
| Sandbox (reagent) | The backend that runs code: `docker`, `e2b`, `boat`, `sail`, `local`. | sandbox | `SandboxBackend` (`packages/agent/src/sandbox/backend.ts`) |
| Tools (reagent) | Built-in tool sets and MCP servers the agent may call. | tools | `packages/agent/src/harness/tools.ts`; MCP servers in `packages/agent/src/mcp.ts` |
| **invoke** | Start an agent from a model, sandbox and tools, and give it a prompt. Also used to send an existing invocation its next prompt. | start an agent | starting a thread turn |
| **Invocation** | One agent with its reagents bound: a conversation, a vessel, a branch. It persists across turns. | agent | thread (`threads` table) |
| Turn | One run of the agent loop, from a prompt to the agent's reply. Not themed. | turn | turn |
| **Vessel** | The running sandbox instance an invocation's tools execute in. A sandbox is the backend; a vessel is one live instance of it. | sandbox instance | machine, `sandboxId` |
| **Spell** | A named, reusable invocation config: reagents, instructions and setup. Invoking a spell starts an invocation from it. | agent template | not built (closest: project settings plus `.multibox/setup.sh`) |
| **Grimoire** | A collection of spells: the `[spells]` in a repo's `kael.toml`, the user's own, or a shared registry. | template library | not built |
| **summon** / **summon** (noun) | An invocation started by another invocation. It reports only to the one that summoned it. | sub-agent | subagent (`subagent` field, `Subagent 1.2` labels) |
| **Archon** | A long-lived invocation that summons others into its circle, reviews their work, and tells the user only what needs them. | coordinator agent | Pilot |
| **Circle** | The invocations an Archon runs. Unlike summons, circle members are full invocations that start from the project's base branch. | coordinated agents | crew |
| **Orb** | Persistent state attached to an invocation: files and notes that outlive a turn and are mounted into each one. Scopes: `personal`, `project`, `archon`. | memory | Drive (`DRIVE_SCOPES`, `.multibox/drive`) |

### Not used

These came up and were rejected; do not introduce them.

- **Realm** (use Vessel), **Forge** (use summon; a spell is authored with `kael grimoire new`), **Spellbook** (use Grimoire), **cast** (use invoke).
- **`grimoire.yaml`**: the config file is `kael.toml`.
- Any name, ability, item, sound, icon or sprite from an existing game. Kael is inspired by the idea of an arcane caster combining three elements, not by any specific character. Never write the names of the game or hero that inspired it, or of its three orbs, anywhere in the product, the docs, commit messages or marketing.

## Files and identifiers

| What | Name |
| --- | --- |
| Config file | `kael.toml` at the repository root |
| Repo-scoped files | `.kael/` (`.kael/setup.sh` replaces `.multibox/setup.sh`) |
| Orbs inside a vessel | `.kael/orbs/` |
| User config | `$XDG_CONFIG_HOME/kael/` (default `~/.config/kael/`) |
| Environment variables | `KAEL_*` |
| Branches the agent creates | `kael/<topic>` |
| npm scope | `@kael/*` (`@kael/sdk`, `@kael/cli`, `@kael/agent`) |

`kael.toml` shape:

```toml
[defaults]
model = "anthropic/claude-opus-5-5"
sandbox = "docker"
tools = ["core"]

[spells.review]
description = "Review the current branch and report bugs, without editing"
model = "anthropic/claude-opus-5-5"
sandbox = "docker"
tools = ["core.read", "github"]
instructions = "Read the diff against main. Report only bugs you can reproduce."

[tools.mcp.github]
command = "github-mcp-server"
args = ["stdio"]
```

## CLI vocabulary

Commands are `kael <verb>` or `kael <noun> <verb>`, built from the terms above. Each command's one-line help says what it does in plain words; the lexicon term is the name, never the explanation.

```
kael init                 Create kael.toml with default model, sandbox and tools
kael invoke [spell] [prompt]
                          Start an agent and give it a prompt
kael ls                   List invocations (running agents)
kael attach <id>          Stream an invocation's output
kael send <id> <prompt>   Send an invocation its next prompt
kael stop <id>            Stop the current turn; the vessel keeps running
kael dispel <id>          End an invocation and delete its vessel (alias: rm)
kael shell <id>           Open a shell in an invocation's vessel
kael grimoire             List spells (agent templates) from repo, user and registry
kael grimoire new <name>  Add a spell to kael.toml
kael orbs <id>            List an invocation's orbs (persistent memory files)
kael reagents             List configured models, sandboxes and tools, and check their credentials
kael keys set <provider>  Store an API key for a model or sandbox provider
```

SDK methods mirror the CLI: `kael.invoke()`, `invocation.send()`, `invocation.stop()`, `invocation.dispel()`, `invocation.summon()`, `invocation.orbs`.

## Code identifiers

- Public surfaces use the lexicon: the CLI, the SDK, `kael.toml` keys, HTTP routes, UI strings and docs.
- Internal identifiers move to the lexicon one concept at a time, in a pull request that renames only that concept, so the code never mixes `thread` and `invocation` for the same thing.
- Persisted names change only with a migration that moves the stored data: database tables and fields, background task ids, secret and environment variable names, storage paths and mobile bundle identifiers.

## Visual identity

Dark, terminal-native, minimal. One accent per reagent, used for that reagent everywhere (CLI output, UI chips, diagrams) and nowhere else.

| Token | Hex | Use |
| --- | --- | --- |
| Obsidian | `#0B0B0F` | Background |
| Basalt | `#15151C` | Raised surfaces |
| Ash | `#8A8798` | Secondary text |
| Bone | `#E8E6EF` | Primary text |
| Violet | `#A78BFA` | Model |
| Cyan | `#22D3EE` | Sandbox and vessel |
| Amber | `#F5B544` | Tools |

Accents carry meaning, so never use them for decoration or for status. Status (success, failure, warning) uses text and symbols first, so it reads without color and in `NO_COLOR` terminals.
