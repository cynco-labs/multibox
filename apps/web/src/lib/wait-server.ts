import "@tanstack/react-start/server-only";

import { WaitError, type WaitPort } from "@kael/agent";
import { Sandboxes, type SandboxSession } from "@kael/agent/sandbox";
import { api } from "@kael/backend/convex/_generated/api";
import { type ThreadWait, waitWakeMetadata } from "@kael/shared/thread-wait";
import { Cause, Effect, Schedule } from "effect";

import { asOwner, asServer } from "#/lib/autopilot-server";
import { ConvexServer } from "#/lib/convex-server";
import { failureMessage } from "#/lib/pilot-server";
import { wakeThread } from "#/lib/thread-wake-server";
import { triggerProcessWait, triggerTimerWait, triggerWaitWake, type WaitOwner, type WaitWake } from "#/lib/wait-trigger";
import { AgentConvex } from "#/trigger/convex";

export const MAX_WAIT_WAKE_RETRIES = 5;
export const MAX_UNREACHABLE_CHECKS = 10;

const MINUTE_MS = 60_000;

function minutesText(ms: number) {
  const minutes = Math.max(1, Math.round(ms / MINUTE_MS));
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

const hint = (trigger: () => Promise<unknown>) => Effect.tryPromise(trigger).pipe(
  Effect.retry({ times: 3, schedule: Schedule.exponential("1 second") }),
  Effect.catch((error) => Effect.logError("Could not schedule a wait; the sweep will pick it up", error)),
);

export function makeWaitPort(turn: {
  readonly grant: { readonly threadId: string; readonly assistantMessageId: string; readonly persistenceToken: string };
  readonly owner: Omit<WaitOwner, "threadId">;
  readonly session: Pick<SandboxSession, "sdk">;
}): WaitPort<AgentConvex> {
  const { grant, session } = turn;
  const owner = { ...turn.owner, threadId: grant.threadId };
  const refused = (error: { readonly cause?: unknown }) =>
    new WaitError({ message: failureMessage(error.cause, "Could not set the wait. Try again, or end your turn and tell the user.") });
  const open = (input: { minutes: number; note: string; name?: string }) =>
    AgentConvex.use((convex) => convex.action(api.waits.openFromAgent, {
      ...grant,
      note: input.note,
      delayMs: input.minutes * MINUTE_MS,
      ...(input.name ? { processName: input.name } : {}),
      ...(owner.organizationId ? { organizationId: owner.organizationId } : {}),
    })).pipe(Effect.mapError(refused));

  return {
    timer: (input) => Effect.gen(function* () {
      const { dueAt } = yield* open(input);
      yield* hint(() => triggerTimerWait(owner, dueAt));
      return `Timer set for ${new Date(dueAt).toISOString()}. End your turn now; this thread resumes by itself then.`;
    }),
    process: (input) => Effect.gen(function* () {
      const processes = yield* Effect.tryPromise({
        try: () => session.sdk.processes(),
        catch: () => new WaitError({ message: "Could not read the machine's background processes. Try again." }),
      });
      const found = processes.find(({ name }) => name === input.name);
      if (!found) return yield* new WaitError({ message: `There is no background process named ${input.name}. Start it with start_process first.` });
      if (found.status === "exited" || found.status === "failed") {
        return `${input.name} has already ended${found.exitCode === null ? "" : ` with exit code ${found.exitCode}`}, so there is nothing to wait for. Read its output with process_logs.`;
      }
      const { waitId } = yield* open(input);
      yield* hint(() => triggerProcessWait(owner, waitId));
      return `Waiting for ${input.name}, for ${minutesText(input.minutes * MINUTE_MS)} at most. End your turn now; this thread resumes by itself when it ends.`;
    }),
    cancel: AgentConvex.use((convex) => convex.action(api.waits.cancelFromAgent, grant)).pipe(
      Effect.mapError(refused),
      Effect.map((count) => count === 0 ? "This thread has no open waits." : `Canceled ${count} ${count === 1 ? "wait" : "waits"}.`),
    ),
  };
}

function waitLine(wait: ThreadWait) {
  const note = `Your note: ${wait.note}`;
  if (!wait.process) return `- The timer you set for ${minutesText(wait.dueAt - wait.startedAt)} is up. ${note}`;
  const { name, ended } = wait.process;
  if (!ended) return `- The background process ${name} is still running after ${minutesText(wait.dueAt - wait.startedAt)}, the most you allowed. ${note}`;
  return ended.exitCode === undefined
    ? `- The background process ${name} can no longer be found; its machine may have restarted. ${note}`
    : `- The background process ${name} ended with exit code ${ended.exitCode}. Read its output with process_logs. ${note}`;
}

export function waitWakeText(due: ReadonlyArray<ThreadWait>, open: ReadonlyArray<ThreadWait>) {
  return [
    "Kael resumed this thread because a wait you set is over. The user did not write this message.",
    due.map(waitLine).join("\n"),
    open.length > 0 ? `Still waiting for:\n${open.map((wait) => `- ${wait.process ? `${wait.process.name}: ` : ""}${wait.note}`).join("\n")}` : undefined,
  ].filter(Boolean).join("\n\n");
}

export const runWaitWake = Effect.fn("runWaitWake")(function* (wake: WaitWake) {
  const convex = yield* ConvexServer;
  const { threadId } = wake;
  const state = yield* convex.query(api.waits.state, { threadId });
  if (!state || state.due.length === 0) return;
  const { due, waits } = state;
  const dueIds = due.map(({ waitId }) => waitId);
  const { watch: _watch, ...owner } = wake;
  const retry = (wake.retry ?? 0) + 1;
  const woken = yield* wakeThread({
    name: "wait-wake",
    projectId: state.projectId,
    threadId,
    text: waitWakeText(due, waits.filter(({ waitId }) => !dueIds.includes(waitId))),
    metadata: waitWakeMetadata(due),
    staleCode: "WAIT_WAKE_STALE",
    undo: (messageId) => convex.mutation(api.waits.restore, {
      threadId,
      messageId,
      waits: due,
      ...(wake.organizationId ? { organizationId: wake.organizationId } : {}),
    }),
    retry: retry <= MAX_WAIT_WAKE_RETRIES ? () => triggerWaitWake({ ...owner, retry }) : undefined,
    failure: "A wait is over, but this thread could not start a turn",
  });
  if (woken === "failed") yield* convex.mutation(api.waits.cancel, { threadId, waitIds: dueIds });
}, (effect, wake) => effect.pipe(asOwner(wake)));

export const checkProcessWait = Effect.fn("checkProcessWait")(function* (owner: WaitOwner, waitId: string, giveUp: boolean) {
  const convex = yield* ConvexServer;
  const { threadId } = owner;
  const state = yield* convex.query(api.waits.state, { threadId });
  const wait = state?.waits.find((open) => open.waitId === waitId);
  if (!wait?.process || state?.due.some((due) => due.waitId === waitId)) return "over";
  const { name, sandboxId } = wait.process;
  const processes = yield* Effect.result(Effect.gen(function* () {
    const machine = yield* Sandboxes.use((sandboxes) => sandboxes.connect(sandboxId));
    yield* machine.keepAlive;
    return yield* Effect.tryPromise(() => machine.sdk.processes());
  }).pipe(Effect.timeout("30 seconds")));
  if (processes._tag === "Failure" && !giveUp) {
    yield* Effect.logWarning("Could not check a background process that a thread waits for", processes.failure);
    return "unreachable";
  }
  const found = processes._tag === "Success" ? processes.success.find((process) => process.name === name) : undefined;
  if (found && (found.status === "running" || found.status === "starting")) return "running";
  const exitCode = found?.exitCode ?? undefined;
  yield* convex.mutation(api.waits.processEnded, { threadId, waitId, ...(exitCode === undefined ? {} : { exitCode }) });
  return "over";
}, (effect, owner) => effect.pipe(asOwner(owner)));

export async function watchProcessWait(
  check: (giveUp: boolean) => Promise<"over" | "running" | "unreachable">,
  pause: () => Promise<unknown>,
) {
  let unreachable = 0;
  for (;;) {
    const status = await check(unreachable >= MAX_UNREACHABLE_CHECKS);
    if (status === "over") return;
    unreachable = status === "unreachable" ? unreachable + 1 : 0;
    await pause();
  }
}

export const sweepWaits = Effect.fn("sweepWaits")(function* () {
  const threads = yield* ConvexServer.use((convex) => convex.query(api.waits.sweep, {}));
  yield* Effect.forEach(threads, ({ due, watch, ...owner }) => Effect.gen(function* () {
    if (due) yield* Effect.tryPromise(() => triggerWaitWake(owner));
    yield* Effect.forEach(watch, (waitId) => Effect.tryPromise(() => triggerProcessWait(owner, waitId)), { discard: true });
  }).pipe(
    Effect.catchCause((cause) => Cause.hasInterruptsOnly(cause)
      ? Effect.failCause(cause)
      : Effect.logError("Could not sweep a waiting thread", Cause.squash(cause))),
  ), { concurrency: 10, discard: true });
}, (effect) => effect.pipe(asServer));
