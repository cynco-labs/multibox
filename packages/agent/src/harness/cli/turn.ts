import { type CliHarness, HARNESS_LABELS } from "@kael/shared/agent-harnesses";
import type { UIMessageChunk } from "ai";
import { type Cause, Clock, Deferred, Duration, Effect, Fiber, Option, Queue, Ref, Schema, type Scope, Stream } from "effect";

import type { SandboxError } from "../../sandbox/errors";
import type { SandboxSession } from "../../sandbox/handle";
import type { AgentTurn, LoopEnd } from "../loop";
import type { ToolFailed } from "../machine-tool";
import { addModelUsage, emptyUsage, type HarnessModel, type LoopUsage } from "../model";
import { TurnRecorder } from "../record";
import { CLI_DEFINITIONS, type CliModel, type ModelEndpoint } from "./definitions";
import { CLI_ROOT, type CliExit, cliPaths, type CliPaths, type CliUnavailable, followCli, inspectCli, installCli, launchCli, saveCliSession, stopCli } from "./process";
import { CliTranscript, parseCliLine } from "./transcript";

export interface CliTurnOptions {
  readonly session: SandboxSession;
  readonly harness: CliHarness;
  readonly model: CliModel;
  readonly endpoint: ModelEndpoint;
  readonly instructions: string;
  readonly request: string;
  readonly history: string | undefined;
  readonly threadId: string;
  readonly messageId: string;
  readonly previousMessageId: string | undefined;
  readonly stopAt?: number | undefined;
  readonly onUsage?: HarnessModel["onUsage"];
  readonly onCost?: ((total: number) => Effect.Effect<void>) | undefined;
  readonly root?: string | undefined;
}

export class CliFailed extends Schema.TaggedError<CliFailed>()("CliFailed", {
  message: Schema.String,
}) {}

export type CliTurnError = CliFailed | CliUnavailable | SandboxError | ToolFailed;

const MAX_LOST_CONNECTIONS = 6;
const MAX_ARGUMENT_BYTES = 90_000;

function asArgument(text: string) {
  const bytes = Buffer.from(text);
  return bytes.length <= MAX_ARGUMENT_BYTES ? text : `${bytes.subarray(0, MAX_ARGUMENT_BYTES).toString("utf8")}\n[cut]`;
}

export function cliPrompt(request: string, history?: string, instructions?: string) {
  return [
    ...(instructions ? [`<instructions>\n${instructions}\n</instructions>`] : []),
    ...(history ? [`The conversation in this thread so far, which you have not seen:\n<conversation>\n${history}\n</conversation>`] : []),
    request,
  ].join("\n\n");
}

function exitMessage(label: string, { code, stderr }: CliExit) {
  if (code === null) return `${label} stopped because its process or this machine was shut down. Send a message to continue.`;
  const detail = stderr.trim();
  return `${label} exited with code ${code}.${detail ? `\n${detail}` : ""}`;
}

interface CliRun {
  readonly options: CliTurnOptions;
  readonly paths: CliPaths;
  readonly usage: Ref.Ref<LoopUsage>;
  readonly recorder: TurnRecorder;
  readonly emit: (chunks: readonly UIMessageChunk[]) => void;
}

const prepareCli = Effect.fnUntraced(function* ({ options, paths }: CliRun, restart: boolean) {
  const { session, harness } = options;
  const definition = CLI_DEFINITIONS[harness];
  const found = yield* inspectCli(session, paths);
  const saved = Option.getOrUndefined(found.session);
  if (found.running && !restart) return { resumed: false, baseline: saved?.messageId === options.messageId ? saved.totals : undefined };
  if (!found.installed) yield* installCli(session, HARNESS_LABELS[harness], definition, paths);
  const earlier = !restart && saved && saved.messageId === options.previousMessageId ? saved : undefined;
  const cliSession = earlier
    ? { id: earlier.sessionId, resumed: true }
    : definition.namesSessions ? { id: yield* Effect.sync(() => crypto.randomUUID()), resumed: false } : undefined;
  const launch = definition.launch({
    model: options.model,
    endpoint: options.endpoint,
    workDir: session.workDir,
    runDir: paths.run,
    instructions: asArgument(options.instructions),
    session: cliSession,
  });
  const prompt = earlier
    ? options.request
    : cliPrompt(options.request, options.history, definition.takesInstructions ? undefined : options.instructions);
  yield* launchCli(session, paths, launch, { prompt, instructions: options.instructions }, restart);
  return { resumed: earlier !== undefined, baseline: earlier?.totals };
});

const meterCli = Effect.fnUntraced(function* ({ options, usage }: CliRun, taken: ReturnType<CliTranscript["take"]>) {
  for (const spent of taken.usages) {
    yield* Ref.update(usage, (total) => ({
      ...addModelUsage(total, spent),
      modelCalls: total.modelCalls + 1,
      contextTokens: CLI_DEFINITIONS[options.harness].reportsContext ? (spent.inputTokens ?? 0) + (spent.outputTokens ?? 0) : 0,
    }));
    if (options.onUsage) yield* options.onUsage(spent);
  }
});

const followToExit = Effect.fnUntraced(function* (run: CliRun, onLine: (line: string) => void) {
  let offset = 0;
  let lost = 0;
  for (;;) {
    const before = offset;
    const followed = yield* Effect.result(followCli(run.options.session, run.paths, offset, (line, end) => {
      offset = end;
      onLine(line);
    }));
    if (followed._tag === "Success" && followed.success.exit) return followed.success.exit;
    lost = followed._tag === "Success" || offset > before ? 0 : lost + 1;
    if (followed._tag === "Failure" && lost >= MAX_LOST_CONNECTIONS) return yield* followed.failure;
    if (lost > 0) yield* Effect.sleep(Duration.seconds(Math.min(2 ** lost, 15)));
  }
});

const runCli = Effect.fnUntraced(function* (run: CliRun, restart: boolean): Effect.fn.Return<LoopEnd, CliTurnError, Scope.Scope> {
  const { options, paths } = run;
  const { session, harness, messageId } = options;
  const { resumed, baseline } = yield* prepareCli(run, restart);
  const transcript = new CliTranscript(session.workDir);
  const readEvent = CLI_DEFINITIONS[harness].events({ callPrefix: messageId, baseline });
  const runSync = Effect.runSyncWith(yield* Effect.context<never>());
  const saveSession = Effect.suspend(() => {
    const totals = transcript.totals ?? baseline;
    return transcript.sessionId
      ? Effect.ignore(saveCliSession(session, paths, { sessionId: transcript.sessionId, messageId, ...(totals ? { totals } : {}) }), { log: "Warn" })
      : Effect.void;
  });
  const named = yield* Deferred.make<void>();
  const saving = yield* Effect.forkScoped(Effect.andThen(Deferred.await(named), saveSession));
  const publish = () => {
    const taken = transcript.take();
    run.emit(taken.chunks);
    runSync(meterCli(run, taken));
  };
  const exit = yield* followToExit(run, (line) => {
    readEvent(parseCliLine(line), transcript);
    publish();
    if (transcript.sessionId) runSync(Deferred.succeed(named, undefined));
  });

  if (resumed && exit.code !== 0 && run.recorder.parts.length === 0) {
    yield* Effect.logWarning(`${HARNESS_LABELS[harness]} could not resume its session, so the turn starts a new one`, transcript.failure ?? exit.stderr);
    return yield* runCli(run, true);
  }
  transcript.finish();
  publish();
  if (transcript.sessionId) yield* Fiber.await(saving);
  if (transcript.totals) yield* saveSession;
  if (transcript.cost !== undefined && options.onCost) yield* options.onCost(transcript.cost);
  if (transcript.failure || exit.code !== 0) {
    return yield* new CliFailed({ message: transcript.failure || exitMessage(HARNESS_LABELS[harness], exit) });
  }
  return { status: "finished", reply: "" };
});

const outOfTime = (stopAt: number | undefined) => stopAt === undefined
  ? Effect.never
  : Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.sleep(Duration.millis(Math.max(0, stopAt - now)))).pipe(
      Effect.as<LoopEnd>({ status: "out-of-time", reply: "" }),
    );

export const startCliTurn = Effect.fnUntraced(function* (options: CliTurnOptions) {
  const recorder = new TurnRecorder();
  const queue = yield* Queue.unbounded<UIMessageChunk, Cause.Done>();
  const usage = yield* Ref.make(emptyUsage);
  const paths = cliPaths({
    root: options.root ?? CLI_ROOT,
    name: options.harness,
    definition: CLI_DEFINITIONS[options.harness],
    threadId: options.threadId,
    messageId: options.messageId,
  });
  const runSync = Effect.runSyncWith(yield* Effect.context<never>());
  const emit = (chunks: readonly UIMessageChunk[]) => {
    for (const chunk of chunks) recorder.apply(chunk);
    if (chunks.length > 0) runSync(Queue.offerAll(queue, chunks));
  };
  const running = yield* Effect.scoped(runCli({ options, paths, usage, recorder, emit }, false)).pipe(
    Effect.withSpan("runCliTurn"),
    Effect.raceFirst(outOfTime(options.stopAt)),
    Effect.ensuring(Queue.end(queue)),
    Effect.forkScoped,
  );
  const detach = Fiber.interrupt(running);
  return {
    stream: Stream.fromQueue(queue),
    recorder,
    usage: Ref.get(usage),
    end: Fiber.join(running),
    stop: Effect.all([detach, Effect.ignore(stopCli(options.session, paths))], { concurrency: "unbounded", discard: true }),
    detach,
  } satisfies AgentTurn<CliTurnError>;
});
