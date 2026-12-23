# Kael

Describe a change, close the laptop, and come back to a pull request.

Kael is a cloud coding agent for web and mobile. Each thread gets its own cloud machine, and you bring your own keys.

[multibox.cynco.ai](https://multibox.cynco.ai)

![A Kael thread with the agent's summary, its diff and the pull request it opened](docs/images/multibox-thread.webp)

## What it does

- **Threads:** each one has its own machine and branch, with live diffs, a terminal and a desktop.
- **Pull requests:** the agent opens them as you, then keeps working until CI is green, review is clean and there are no conflicts.
- **Pilots:** a long-lived thread that starts other threads, reviews their work and tells you only what needs you.
- **Your choice of agent:** run a thread on Kael's own agent, or on Claude Code, Codex, OpenCode, Grok Build or Amp.
- **Subagents:** a thread can split off work to helpers that run beside it.

## What you need

- An API key from [Anthropic](https://platform.claude.com/settings/keys), [OpenAI](https://platform.openai.com/api-keys), Google, xAI or OpenRouter. It never enters a thread's machine. An [Amp](https://ampcode.com/settings/security#access-token) access token works too, but it does enter the machine, because Amp signs in from there.
- An account with a sandbox provider, which runs the machines and bills you directly: [Boat](https://boat.dev), or Sail, BoxCompute, Bruny, E2B, Daytona or Freestyle with your own key.
- A GitHub account.

Connect all three in Settings.

## How it works

1. The web or mobile app saves your message in [Convex](https://convex.dev), which keeps every client live.
2. A [Trigger.dev](https://trigger.dev) worker runs Kael's own agent loop and calls the model with your key.
3. The agent's tools read, edit and run code in the thread's machine. Claude Code, Codex, OpenCode and Grok Build run in that machine themselves and reach the model through Kael, so your key stays out of it. Amp talks to its own service directly.

The reasons behind the design are in the [decision records](docs/adr/README.md).

## Prepare your repository

Commit a `.multibox/setup.sh` and Kael runs it before the agent starts, and again only when it changes:

```sh
pnpm install --frozen-lockfile
```

## Development

Use the Node version in `.node-version` and pnpm 10.

```bash
pnpm install
pnpm dev:setup   # create your Convex project
pnpm dev         # web, mobile, Convex and the Trigger.dev worker
```

Before the first `pnpm dev`, set up the services and keys in the [self-hosting guide](docs/self-hosting.md). The web app runs on [localhost:3001](http://localhost:3001).

Before you open a pull request:

```bash
pnpm check
pnpm test
```

| Path | What it holds |
| --- | --- |
| `apps/web` | Web app, API routes and Trigger.dev tasks |
| `apps/mobile` | [Expo app](apps/mobile/README.md) |
| `packages/agent` | Agent loop, tools and machines |
| `packages/backend` | Convex schema and functions |
| `packages/landing` | Landing page: markup, behaviour and 3D scene, written in [Blood](https://github.com/anomalyco/blood). `pnpm --filter @kael/landing generate` rebuilds the committed `landing.wasm` and `page.html` |
| `packages/shared` | Code shared by web, mobile and backend |
| `packages/ui` | Shared components and design tokens |

## License

Kael is proprietary software built on Autopr by Shujan Shaikh, which is MIT licensed. Keep its copyright and permission notice in [LICENSE](LICENSE) in every copy or substantial portion of the code, including app builds you distribute.
