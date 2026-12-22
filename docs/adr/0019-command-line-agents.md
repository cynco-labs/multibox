# ADR 0019: Claude Code, Codex, OpenCode, Grok Build and Amp next to Kael's own agent

**Status:** Accepted. Replaces [ADR 0011](0011-own-harness-outside-the-vm.md)'s rejection of vendor agents in the VM. Kael's own loop stays the default.

## Decisions

- A thread can run on Kael's own loop or on a vendor's command-line agent. People already know these agents and tune their repositories for them. The list, and which providers each one runs, is `packages/shared/src/agent-harnesses.ts`. What Kael needs to know about one agent (package, pinned version, arguments, event reader) is one entry in `packages/agent/src/harness/cli/definitions.ts`.
- The user's model key never enters the VM (Amp, below, has no model key). That was the reason for rejecting this design before. The agent gets a signed token that names one turn, and calls the model through `/api/model-proxy` in the web Worker. For each token the proxy checks in Convex that the turn is still the thread's running turn, at most every 30 seconds, then adds the owner's key or ChatGPT plan. When the turn ends or is stopped, the token stops working.
- The proxy passes on only model calls, never a provider's file, billing or key endpoints, and only for the provider the turn runs on. Code in the VM can still spend the user's credit through the proxy while the turn runs. Kael accepts that: the agent itself can do the same.
- The proxy runs before the TanStack handler in `apps/web/src/server.ts`, because its requests carry no session. It streams the provider's reply through unread.
- The proxy needs a public https address, which Kael takes from `WORKOS_REDIRECT_URI`. A sandbox cannot reach localhost, so these agents do not run against a local web app. The turn is refused before it starts, with that reason.
- The agent runs detached in the VM and writes its events to a log. The worker follows the log by byte offset. A lost connection, or a worker that hands over after 45 minutes, reads on from the log while the agent keeps working. A new worker reads the log from the start, because its stream starts empty.
- Each reader turns the agent's events into the message parts Kael's own tools produce, so both clients render them the same way and a later turn on another agent can read them. Tools Kael does not have keep their own names.
- The agent keeps its own session between turns. When another agent worked on the thread in between, or the session is gone, it starts a new session with the last 60,000 characters of the conversation as text.
- Versions are pinned and installed from npm into the VM on first use, while the rest of the turn is prepared. A project's setup snapshot also holds the agents its threads use, so later threads skip the install; a snapshot without the thread's agent is rebuilt in the background. An update is a change to the definition with its reader tests, because the event formats are not stable interfaces.
- Pilots, side threads and subagents that share their parent's machine stay on Kael's loop: they depend on its tools (`crew_*`, `subagent_*`, `thread_read`) or on read-only access the vendors' agents do not have. Subagents on their own machine also start on Kael's loop.
- The agents read `AGENTS.md` and `CLAUDE.md` themselves, so Kael does not send those. It sends its rules for Git, safety and replies, plus the Drive and skills.
- Codex reports token totals for the whole session, so Kael stores the last total and counts the difference. It does not report the size of the context, so the context meter is empty for Codex.
- For Claude Code, Kael replaces `ANTHROPIC_API_KEY` and `ANTHROPIC_BASE_URL` in the agent's own process. A project that needs its own values for tests has to load them from its environment file.

## Amp

- Amp picks the models itself and bills its own account, so it is a provider with four modes as its "models" and Amp as its only agent. Kael's own loop cannot run it: Pilots, side threads and subagents on such a thread fall back to the user's first model provider.
- Its access token does enter the VM, unlike every other key. Amp's client talks to ampcode.com over its own protocol, which the model proxy cannot carry. Anything that runs in the machine during an Amp turn can read the token, so Settings and the model picker say so. The user can revoke it at ampcode.com.
- Kael sends the launch data over stdin, so the token is not part of a command a sandbox provider might log.
- Amp has no option for extra instructions, so a new Amp thread gets them at the top of its first message.
- Amp keeps the conversation on ampcode.com under the user's own visibility setting. It does not report what a turn cost or how large the model's context is, so Kael shows neither.

## Rejected

- Putting the user's key in the VM: any code in the repository could read it and keep it.
- Running the vendors' agents in the worker with remote tools: their file and shell tools only act on the machine they run on.
- `latest` versions: an update could change the event format and break every turn at once.
