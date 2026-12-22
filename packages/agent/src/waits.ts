import { MAX_PROCESS_WAIT_MS, MAX_TIMER_WAIT_MS } from "@kael/shared/thread-wait";
import { Effect, Schema } from "effect";

import { TrimmedText } from "./internal/schema";
import { agentTool, type AgentTool } from "./tool";

const MAX_TIMER_MINUTES = MAX_TIMER_WAIT_MS / 60_000;
const MAX_PROCESS_MINUTES = MAX_PROCESS_WAIT_MS / 60_000;
const DEFAULT_PROCESS_MINUTES = 60;

export class WaitError extends Schema.TaggedError<WaitError>()("WaitError", {
  message: Schema.String,
}) {}

const Note = TrimmedText(1, 200, "What you are waiting for and what you will do then, in one sentence. The user sees it while the thread waits, and you get it back when it resumes.");

const Minutes = (longest: number, description: string) =>
  Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: longest })).annotate({ description });

const TimerInput = Schema.Struct({
  minutes: Minutes(MAX_TIMER_MINUTES, `How many minutes from now to resume, 1 to ${MAX_TIMER_MINUTES} (7 days).`),
  note: Note,
});

const ProcessInput = Schema.Struct({
  name: TrimmedText(1, 128, "The name you gave the process in start_process."),
  minutes: Minutes(MAX_PROCESS_MINUTES, `Resume after this many minutes even if the process still runs, 1 to ${MAX_PROCESS_MINUTES} (default ${DEFAULT_PROCESS_MINUTES}).`)
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(DEFAULT_PROCESS_MINUTES))),
  note: Note,
});

export interface WaitPort<R> {
  readonly timer: (input: typeof TimerInput.Type) => Effect.Effect<string, unknown, R>;
  readonly process: (input: typeof ProcessInput.Type) => Effect.Effect<string, unknown, R>;
  readonly cancel: Effect.Effect<string, unknown, R>;
}

export const WAIT_GUIDELINES = [
  "To wait for something, never sleep or poll in a loop. Call wait_for_timer, or wait_for_process for a command that you started with start_process, then end your turn and say what you are waiting for. A new turn starts by itself when the wait is over.",
  "Wait only when the work depends on it, and choose the longest delay that still serves the user. Call cancel_waits when the user changes direction and an earlier wait no longer matters.",
] as const;

export const waitTools = <R>(port: WaitPort<R>): AgentTool<R>[] => [
  agentTool(
    "wait_for_timer",
    "Resume this thread by itself after a delay. End your turn after calling it: nothing runs meanwhile, and the machine may sleep.",
    TimerInput,
    port.timer,
  ),
  agentTool(
    "wait_for_process",
    "Resume this thread by itself when a background process started with start_process ends. End your turn after calling it: the machine stays awake until the process ends or the time is up.",
    ProcessInput,
    port.process,
  ),
  agentTool("cancel_waits", "Cancel every open wait of this thread. It does not stop background processes.", Schema.Struct({}), () => port.cancel),
];
