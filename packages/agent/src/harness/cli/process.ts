import { type CliHarness, HARNESS_LABELS } from "@kael/shared/agent-harnesses";
import { Effect, Schema } from "effect";

import type { SandboxSession } from "../../sandbox/handle";
import { SANDBOX_HOME } from "../../sandbox/repo-path";
import { sdkCall } from "../../sandbox/sdk-attach";
import { shellQuote } from "../../sandbox/shell";
import { runGuestScript } from "../guest";
import { CLI_DEFINITIONS, INSTRUCTIONS_FILE, PROMPT_FILE, type CliLaunch } from "./definitions";

export const CLI_ROOT = `${SANDBOX_HOME}/.multibox/cli`;

const INSTALL_TIMEOUT_MS = 280_000;
const FOLLOW_MS = 240_000;
const FOLLOW_GRACE_MS = 30_000;
const KEPT_STREAM_BYTES = 64 * 1_024;
const MISSING_RUNTIME = { header: `{"failure":"This machine has no Node.js, which Kael needs to run a command-line agent. Install Node.js 22 in .multibox/setup.sh, or choose Kael as the agent."}`, body: "" };

export class CliUnavailable extends Schema.TaggedError<CliUnavailable>()("CliUnavailable", {
  message: Schema.String,
}) {}

const TokenTotals = Schema.Struct({ input: Schema.Finite, cached: Schema.Finite, cacheWrites: Schema.Finite, output: Schema.Finite });

const SavedSession = Schema.Struct({
  sessionId: Schema.String,
  messageId: Schema.String,
  totals: Schema.optionalKey(TokenTotals),
});
export type SavedSession = typeof SavedSession.Type;

const Inspected = Schema.Struct({
  installed: Schema.Boolean,
  running: Schema.Boolean,
  session: Schema.NullOr(Schema.Unknown),
});

const decodeInspected = Schema.decodeUnknownEffect(Schema.fromJsonString(Inspected));
const decodeSession = Schema.decodeUnknownOption(SavedSession);

export interface CliPaths {
  readonly install: string;
  readonly bin: string;
  readonly runs: string;
  readonly run: string;
  readonly session: string;
}

export const cliRelease = (harness: CliHarness) => `${harness}-${CLI_DEFINITIONS[harness].version}`;

function cliInstall(root: string, harness: CliHarness) {
  const install = `${root}/${cliRelease(harness)}`;
  return { install, bin: `${install}/node_modules/.bin/${CLI_DEFINITIONS[harness].bin}` };
}

export function cliPaths(options: { readonly root: string; readonly harness: CliHarness; readonly threadId: string; readonly messageId: string }): CliPaths {
  const { root, harness, threadId, messageId } = options;
  const thread = `${root}/threads/${threadId}`;
  return {
    ...cliInstall(root, harness),
    runs: `${thread}/runs`,
    run: `${thread}/runs/${messageId}`,
    session: `${thread}/${harness}.json`,
  };
}

const INSPECT = String.raw`
let session = null;
try { session = JSON.parse(fs.readFileSync(input.session, "utf8")); } catch {}
say({ installed: fs.existsSync(input.bin), running: fs.existsSync(input.run + "/pid"), session });
`;

export const inspectCli = Effect.fnUntraced(function* (session: SandboxSession, paths: CliPaths) {
  const { header } = yield* runGuestScript(session, INSPECT, { bin: paths.bin, run: paths.run, session: paths.session }, MISSING_RUNTIME);
  const inspected = yield* decodeInspected(header).pipe(
    Effect.mapError(() => new CliUnavailable({ message: "Could not read the command-line agent's state on this machine." })),
  );
  return { ...inspected, session: decodeSession(inspected.session) };
});

export const installCli = Effect.fn("installCli")(function* (session: SandboxSession, harness: CliHarness, root = CLI_ROOT) {
  const { packageName, version } = CLI_DEFINITIONS[harness];
  const { install, bin } = cliInstall(root, harness);
  const command = [
    `test ! -e ${shellQuote(bin)} || exit 0`,
    `command -v npm >/dev/null || { echo "npm is not installed on this machine" >&2; exit 127; }`,
    `part=${shellQuote(install)}.$$`,
    `rm -rf "$part" && mkdir -p "$part" || exit 1`,
    `npm install --prefix "$part" --no-audit --no-fund --no-save --include=optional --ignore-scripts=false --loglevel=error ${shellQuote(`${packageName}@${version}`)} || { rm -rf "$part"; exit 1; }`,
    `if [ -e ${shellQuote(install)} ]; then rm -rf "$part"; else mv "$part" ${shellQuote(install)}; fi`,
    `test -e ${shellQuote(bin)}`,
  ].join("\n");
  const result = yield* sdkCall(session.sandbox.id, (signal) => session.sdk.run(command, {
    cwd: "/",
    timeoutMs: INSTALL_TIMEOUT_MS,
    maxOutputBytes: KEPT_STREAM_BYTES,
    signal,
  }));
  if (result.exitCode === 0) return;
  const reason = result.timedOut ? "the download timed out" : (result.stderr || result.stdout).trim().slice(-1_000) || `npm exited with code ${result.exitCode}`;
  return yield* new CliUnavailable({ message: `Could not install ${HARNESS_LABELS[harness]} on this machine: ${reason}` });
});

const RUN = `dir="$1"; shift; "$@" <"$dir/${PROMPT_FILE}" >"$dir/out" 2>"$dir/err"; echo $? >"$dir/exit.part"; mv "$dir/exit.part" "$dir/exit"`;

const LAUNCH = String.raw`
const { spawn } = require("child_process");
const path = require("path");
if (!input.restart && fs.existsSync(input.run + "/pid")) {
  say({ started: false });
  process.exit(0);
}
let earlier = [];
try { earlier = fs.readdirSync(input.runs); } catch {}
for (const name of earlier) {
  const dir = path.join(input.runs, name);
  if (!fs.existsSync(dir + "/exit")) {
    try { process.kill(-Number(fs.readFileSync(dir + "/pid", "utf8")), "SIGKILL"); } catch {}
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
fs.mkdirSync(input.run, { recursive: true, mode: 0o700 });
for (const [name, content] of Object.entries(input.files)) fs.writeFileSync(path.join(input.run, name), content, { mode: 0o600 });
const env = { ...process.env };
for (const name of input.unset) delete env[name];
Object.assign(env, input.env);
const child = spawn("bash", ["-c", input.script, "bash", input.run, input.bin, ...input.args], { cwd: input.cwd, env, detached: true, stdio: "ignore" });
child.on("error", (error) => fail(String(error.message)));
child.on("spawn", () => {
  fs.writeFileSync(input.run + "/pid", String(child.pid));
  child.unref();
  say({ started: true });
  process.exit(0);
});
`;

export const launchCli = (
  session: SandboxSession,
  paths: CliPaths,
  launch: CliLaunch,
  files: { readonly prompt: string; readonly instructions: string },
  restart: boolean,
) =>
  runGuestScript(session, LAUNCH, {
    restart,
    run: paths.run,
    runs: paths.runs,
    bin: paths.bin,
    cwd: session.workDir,
    script: RUN,
    args: launch.args,
    env: launch.env,
    unset: launch.unset ?? [],
    files: { [PROMPT_FILE]: files.prompt, [INSTRUCTIONS_FILE]: files.instructions },
  }, undefined, { secret: true });

const SAVE_SESSION = String.raw`
const path = require("path");
fs.mkdirSync(path.dirname(input.path), { recursive: true });
fs.writeFileSync(input.path + ".part", JSON.stringify(input.session));
fs.renameSync(input.path + ".part", input.path);
say({ saved: true });
`;

export const saveCliSession = (session: SandboxSession, paths: CliPaths, saved: SavedSession) =>
  runGuestScript(session, SAVE_SESSION, { path: paths.session, session: saved });

const STOP = String.raw`
let pid = 0;
try { pid = Number(fs.readFileSync(input.run + "/pid", "utf8")); } catch {}
const send = (signal) => { try { process.kill(-pid, signal); return true; } catch { return false; } };
const finished = () => fs.existsSync(input.run + "/exit") || !send(0);
if (!pid || finished()) {
  say({ stopped: false });
  process.exit(0);
}
send("SIGTERM");
const until = Date.now() + 1000;
const wait = () => {
  if (finished() || Date.now() > until) {
    send("SIGKILL");
    say({ stopped: true });
    process.exit(0);
  }
  setTimeout(wait, 50);
};
wait();
`;

export const stopCli = (session: SandboxSession, paths: CliPaths) => runGuestScript(session, STOP, { run: paths.run });

const FOLLOW = String.raw`const fs = require("fs");
const input = JSON.parse(Buffer.from(process.argv[1], "base64").toString());
const until = Date.now() + input.ms;
const LONG_LINE = 262144;
const LONG_TEXT = 60000;
const write = (text) => new Promise((resolve) => process.stdout.write(text, resolve));
const ascii = (text) => text.replace(/[^\x20-\x7e\t]/g, (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
const shorten = (line) => {
  try {
    return JSON.stringify(JSON.parse(line), (_, value) => typeof value === "string" && value.length > LONG_TEXT ? value.slice(0, LONG_TEXT) + "\n[cut]" : value);
  } catch {
    return "";
  }
};
const read = (name) => { try { return fs.readFileSync(input.run + "/" + name, "utf8"); } catch { return ""; } };
const alive = () => {
  const pid = Number(read("pid"));
  if (!pid) return false;
  try { process.kill(-pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
};
let fd;
let offset = input.offset;
let position = offset;
let parts = [];
const block = Buffer.allocUnsafe(65536);
const send = async (line, size) => {
  const text = size > LONG_LINE ? shorten(line) : line;
  await write(offset + " " + (offset + size) + " " + ascii(text) + "\n");
  offset += size;
};
const drain = async () => {
  if (fd === undefined) {
    try { fd = fs.openSync(input.run + "/out", "r"); } catch { return false; }
  }
  let any = false;
  for (;;) {
    const size = fs.readSync(fd, block, 0, block.length, position);
    if (size === 0) return any;
    any = true;
    position += size;
    let start = 0;
    for (let at = block.indexOf(10); at >= 0 && at < size; at = block.indexOf(10, start)) {
      parts.push(Buffer.from(block.subarray(start, at + 1)));
      const line = Buffer.concat(parts);
      parts = [];
      start = at + 1;
      await send(line.subarray(0, line.length - 1).toString("utf8"), line.length);
    }
    if (start < size) parts.push(Buffer.from(block.subarray(start, size)));
  }
};
const run = async () => {
  for (;;) {
    const ended = fs.existsSync(input.run + "/exit") || !alive();
    const any = await drain();
    if (ended) {
      const rest = Buffer.concat(parts);
      if (rest.length) await send(rest.toString("utf8"), rest.length);
      const code = read("exit").trim();
      await write("end " + ascii(JSON.stringify({ code: code === "" ? null : Number(code), stderr: read("err").slice(-2000) })) + "\n");
      return;
    }
    if (Date.now() > until) return write("more\n");
    await new Promise((resolve) => setTimeout(resolve, any ? 25 : 100));
  }
};
run().then(() => process.exit(0), (error) => { process.stderr.write(String(error && error.message)); process.exit(1); });
`;

const CliExit = Schema.Struct({ code: Schema.NullOr(Schema.Int), stderr: Schema.String });
export type CliExit = typeof CliExit.Type;
const decodeExit = Schema.decodeUnknownSync(Schema.fromJsonString(CliExit));

const LINE = /^(\d+) (\d+) (.*)$/;

export interface Followed {
  readonly offset: number;
  readonly exit?: CliExit;
}

export const followCli = (
  session: SandboxSession,
  paths: CliPaths,
  from: number,
  onLine: (line: string, end: number) => void,
  followMs = FOLLOW_MS,
) => sdkCall(session.sandbox.id, async (signal): Promise<Followed> => {
  const payload = Buffer.from(JSON.stringify({ run: paths.run, offset: from, ms: followMs })).toString("base64");
  const following = session.sdk.run(`env -u NODE_OPTIONS node -e ${shellQuote(FOLLOW)} ${payload}`, {
    cwd: "/",
    timeoutMs: followMs + FOLLOW_GRACE_MS,
    maxOutputBytes: KEPT_STREAM_BYTES,
    signal,
  });
  const settled = following.then((result) => ({ result }), (error: unknown) => ({ error }));
  let offset = from;
  let buffer = "";
  let exit: CliExit | undefined;
  let complete = false;
  for await (const { stream, text } of following) {
    if (stream !== "stdout") continue;
    buffer += text;
    for (let newline = buffer.indexOf("\n"); newline >= 0; newline = buffer.indexOf("\n")) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line === "more") complete = true;
      else if (line.startsWith("end ")) exit = decodeExit(line.slice(4));
      else {
        const [, start, end, content = ""] = LINE.exec(line) ?? [];
        if (Number(start) !== offset) return { offset };
        offset = Number(end);
        onLine(content, offset);
      }
    }
  }
  const outcome = await settled;
  if ("error" in outcome) throw outcome.error;
  if (exit) return { offset, exit };
  if (!complete && offset === from) throw new Error(outcome.result.stderr.trim() || "The connection to the running agent was lost.");
  return { offset };
});
