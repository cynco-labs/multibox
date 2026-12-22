import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { it } from "@effect/vitest";
import type { CliHarness } from "@kael/shared/agent-harnesses";
import type { Provider } from "@opencoredev/sandbox-sdk/provider";
import { Clock, Effect, Stream } from "effect";
import { describe, expect } from "vite-plus/test";

import { hostProvider, hostSession } from "../../test/host";
import { CLI_DEFINITIONS } from "./definitions";
import { startCliTurn, type CliTurnOptions } from "./turn";

const CAPTURED = fileURLToPath(new URL("fixtures/claude.jsonl", import.meta.url));
const SESSION = "5b2a4d3e-1111-4222-8333-444455556666";

const makeMachine = (script: string, wrap: (provider: Provider) => Provider = (provider) => provider, harness: CliHarness = "claude-code") => Effect.acquireRelease(
  Effect.promise(async () => {
    const dir = mkdtempSync(join(tmpdir(), "kael-cli-"));
    const workDir = join(dir, "repo");
    const root = join(dir, "cli");
    const definition = CLI_DEFINITIONS[harness];
    const bin = join(root, `${harness}-${definition.version}`, "node_modules", ".bin");
    mkdirSync(workDir, { recursive: true });
    mkdirSync(bin, { recursive: true });
    const log = join(dir, "calls");
    writeFileSync(join(bin, definition.bin), `#!/bin/bash\nprintf '%s\\n' "$*" >>${log}.args\ncat >>${log}.prompts\nprintf '%s\\n' "$ANTHROPIC_BASE_URL $ANTHROPIC_API_KEY\${ANTHROPIC_AUTH_TOKEN-}" >>${log}.env\n${script}\n`);
    chmodSync(join(bin, definition.bin), 0o755);
    const read = (name: string) => existsSync(`${log}.${name}`) ? readFileSync(`${log}.${name}`, "utf8") : "";
    return { dir, root, workDir, read, session: await hostSession(workDir, wrap(hostProvider())) };
  }),
  ({ dir }) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
);

type Machine = Effect.Success<ReturnType<typeof makeMachine>>;

const start = (machine: Machine, options: Partial<CliTurnOptions> = {}) => startCliTurn({
  session: machine.session,
  root: machine.root,
  harness: "claude-code",
  model: { provider: "anthropic", modelId: "claude-sonnet-5-6", reasoning: "high" },
  endpoint: { url: "https://kael.test/api/model-proxy", token: "turn-token" },
  instructions: "Be brief.",
  request: "Do the thing",
  history: undefined,
  threadId: "thread-1",
  messageId: "message-1",
  previousMessageId: undefined,
  ...options,
});

const finish = Effect.fnUntraced(function* (machine: Machine, options?: Partial<CliTurnOptions>) {
  const turn = yield* start(machine, options);
  const chunks = yield* Stream.runCollect(turn.stream);
  return { turn, chunks, end: yield* Effect.result(turn.end) };
});

describe("command-line agent turn", () => {
  it.live("streams the agent's work and reports its usage", () => Effect.gen(function* () {
    const machine = yield* makeMachine(`cat ${CAPTURED}`);
    let cost = 0;
    const { turn, end } = yield* finish(machine, { onCost: (total) => Effect.sync(() => { cost = total; }) });
    expect(end).toMatchObject({ _tag: "Success", success: { status: "finished" } });
    expect(turn.recorder.parts.at(-1)).toMatchObject({ type: "text", text: "All done." });
    expect(turn.recorder.parts).toHaveLength(15);
    expect(yield* turn.usage).toMatchObject({ modelCalls: 5, inputTokens: 725, contextTokens: 165 });
    expect(cost).toBe(0.0020825);
    expect(machine.read("prompts")).toBe("Do the thing");
    expect(machine.read("env")).toBe("https://kael.test/api/model-proxy/anthropic turn-token\n");
    expect(machine.read("args")).toContain("--model claude-sonnet-5-6 --effort high --session-id ");
  }).pipe(Effect.scoped));

  it.live("resumes its session on the next turn, and starts over with the history after other work", () => Effect.gen(function* () {
    const machine = yield* makeMachine(`cat ${CAPTURED}`);
    yield* finish(machine);
    yield* finish(machine, { messageId: "message-2", previousMessageId: "message-1", history: "earlier talk" });
    expect(machine.read("args").split("\n")[1]).toContain(`--resume ${SESSION}`);
    expect(machine.read("prompts")).not.toContain("earlier talk");
    yield* finish(machine, { messageId: "message-4", previousMessageId: "message-3", history: "earlier talk" });
    expect(machine.read("args").split("\n")[2]).toContain("--session-id ");
    expect(machine.read("prompts")).toContain("<conversation>\nearlier talk\n</conversation>\n\nDo the thing");
  }).pipe(Effect.scoped));

  it.live("signs Amp in with the token, never in a command, and continues its thread", () => Effect.gen(function* () {
    const commands: string[] = [];
    const reply = JSON.stringify({ type: "assistant", session_id: "T-1", parent_tool_use_id: null, message: { id: "m", content: [{ type: "text", text: "Hi" }] } });
    const init = JSON.stringify({ type: "system", subtype: "init", session_id: "T-1" });
    const machine = yield* makeMachine(`printf '%s' "$AMP_URL $AMP_API_KEY" >token\necho '${init}'\necho '${reply}'`, (provider) => ({
      ...provider,
      exec: (id, input) => {
        commands.push(input.command);
        return provider.exec(id, input);
      },
    }), "amp");
    const amp = {
      harness: "amp",
      model: { provider: "amp", modelId: "high" },
      endpoint: { url: "https://amp.test", token: "sgamp_secret" },
    } as const;
    const first = yield* finish(machine, amp);
    expect(first.end._tag).toBe("Success");
    expect(readFileSync(join(machine.workDir, "token"), "utf8")).toBe("https://amp.test sgamp_secret");
    expect(machine.read("prompts")).toBe("<instructions>\nBe brief.\n</instructions>\n\nDo the thing");
    yield* finish(machine, { ...amp, messageId: "message-2", previousMessageId: "message-1", request: "Go on" });
    expect(machine.read("prompts").endsWith("Do the thingGo on")).toBe(true);
    expect(machine.read("args").trim().split("\n")).toEqual([
      "--execute --stream-json-thinking --dangerously-allow-all --no-archive-after-execute --mode high",
      "threads continue T-1 --execute --stream-json-thinking --dangerously-allow-all --mode high",
    ]);
    const sent = commands.join("\n");
    expect(sent).not.toContain("sgamp_secret");
    for (const [encoded] of sent.matchAll(/[\w+/]{40,}={0,2}/g)) expect(Buffer.from(encoded, "base64").toString()).not.toContain("sgamp_secret");
  }).pipe(Effect.scoped));

  it.live("starts a new session when the saved one is gone", () => Effect.gen(function* () {
    const machine = yield* makeMachine(`case "$*" in *--resume*) echo "No conversation found" >&2; exit 1;; esac\ncat ${CAPTURED}`);
    yield* finish(machine);
    const { turn, end } = yield* finish(machine, { messageId: "message-2", previousMessageId: "message-1", history: "earlier talk" });
    expect(end._tag).toBe("Success");
    expect(turn.recorder.parts).toHaveLength(15);
    expect(machine.read("args").trim().split("\n")).toHaveLength(3);
    expect(machine.read("prompts")).toContain("earlier talk");
  }).pipe(Effect.scoped));

  it.live("lets a new worker take over the running agent without starting it again", () => Effect.gen(function* () {
    const machine = yield* makeMachine(`head -20 ${CAPTURED}; while [ ! -e go ]; do sleep 0.05; done; tail -n +21 ${CAPTURED}`);
    const first = yield* start(machine, { stopAt: (yield* Clock.currentTimeMillis) + 1_500 });
    yield* Stream.runDrain(first.stream);
    expect(yield* first.end).toMatchObject({ status: "out-of-time" });
    expect(first.recorder.parts.length).toBeGreaterThan(0);
    writeFileSync(join(machine.workDir, "go"), "");
    const { turn, end } = yield* finish(machine);
    expect(end._tag).toBe("Success");
    expect(turn.recorder.parts).toHaveLength(15);
    expect(machine.read("args").trim().split("\n")).toHaveLength(1);
  }).pipe(Effect.scoped));

  it.live("stops the agent's process", () => Effect.gen(function* () {
    const machine = yield* makeMachine(`head -5 ${CAPTURED}; sleep 1.5; touch survived; sleep 30`);
    const turn = yield* start(machine);
    yield* Stream.runHead(turn.stream);
    yield* turn.stop;
    yield* Effect.sleep("2 seconds");
    expect(existsSync(join(machine.workDir, "survived"))).toBe(false);
  }).pipe(Effect.scoped));

  it.live("fails with what the agent printed", () => Effect.gen(function* () {
    const machine = yield* makeMachine(`echo "bad flag" >&2; exit 4`);
    const { end } = yield* finish(machine);
    expect(end).toMatchObject({ _tag: "Failure", failure: { message: "Claude Code exited with code 4.\nbad flag" } });
  }).pipe(Effect.scoped));

  it.live("keeps every line when the stream drops and when text spans chunks", () => Effect.gen(function* () {
    const words = "héllo ✅ ".repeat(40_000);
    const event = JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { id: "m", content: [{ type: "text", text: "naïve ✅" }, { type: "tool_use", id: "t", name: "Bash", input: { command: words } }] } });
    let drops = 0;
    const machine = yield* makeMachine(`cat big.jsonl ${CAPTURED}`, (provider) => ({
      ...provider,
      exec: (id, input) => {
        if (!input.command.includes("LONG_LINE") || drops >= 2) return provider.exec(id, input);
        drops += 1;
        let sent = 0;
        return provider.exec(id, {
          ...input,
          onChunk: (chunk) => {
            sent += 1;
            if (sent !== 1) input.onChunk(chunk);
          },
        });
      },
    }));
    writeFileSync(join(machine.workDir, "big.jsonl"), `${event}\n`);
    const { turn, end } = yield* finish(machine);
    expect(end._tag).toBe("Success");
    expect(turn.recorder.parts[1]).toMatchObject({ type: "text", text: "naïve ✅" });
    const bash = turn.recorder.parts[2];
    expect(bash).toMatchObject({ type: "tool-bash", input: { command: `${words.slice(0, 60_000)}\n[cut]` } });
    expect(turn.recorder.parts.at(-1)).toMatchObject({ type: "text", text: "All done." });
  }).pipe(Effect.scoped));
});
