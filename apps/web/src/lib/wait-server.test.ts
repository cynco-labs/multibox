import { vi } from "vite-plus/test";

const fakes = vi.hoisted(() => ({ startTurn: vi.fn(), wake: vi.fn(), timer: vi.fn(), process: vi.fn() }));

vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("#/lib/agent-turn-start-server", () => ({ startThreadAgentTurn: fakes.startTurn }));
vi.mock("#/lib/autopilot-server", () => ({ asOwner: () => (effect: unknown) => effect, asServer: (effect: unknown) => effect }));
vi.mock("#/lib/wait-trigger", () => ({ triggerWaitWake: fakes.wake, triggerTimerWait: fakes.timer, triggerProcessWait: fakes.process }));

import { describe, expect, it } from "@effect/vitest";
import { Sandboxes } from "@kael/agent/sandbox";
import { ConvexError } from "convex/values";
import { getFunctionName, type FunctionReference } from "convex/server";
import { Effect } from "effect";
import { beforeEach } from "vite-plus/test";

import { AgentConvex, AgentConvexError } from "#/trigger/convex";
import { ApiError } from "./api-route-server";
import { ConvexServer } from "./convex-server";
import {
  checkProcessWait,
  makeWaitPort,
  MAX_UNREACHABLE_CHECKS,
  MAX_WAIT_WAKE_RETRIES,
  runWaitWake,
  sweepWaits,
  waitWakeText,
  watchProcessWait,
} from "./wait-server";

const owner = { threadId: "thread-1", authorId: "user-1" };
const timer = { waitId: "w1", note: "Check the deploy", startedAt: 0, dueAt: 600_000 };
const build = { waitId: "w2", note: "Read the errors", startedAt: 0, dueAt: 3_600_000, process: { name: "build", sandboxId: "box-1" } };

let answer: unknown;
const mutations: Array<[string, Record<string, unknown>]> = [];
const convex = {
  query: () => Effect.sync(() => answer),
  mutation: (ref: FunctionReference<"mutation">, args: Record<string, unknown>) => Effect.sync(() => void mutations.push([getFunctionName(ref), args])),
} as never;
const withConvex = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provideService(ConvexServer, convex)) as Effect.Effect<A, unknown>;

beforeEach(() => {
  answer = { projectId: "project-1", waits: [timer, build], due: [timer] };
  mutations.length = 0;
  fakes.startTurn.mockReset().mockReturnValue(Effect.succeed({ runId: "run-1" }));
  for (const trigger of [fakes.wake, fakes.timer, fakes.process]) trigger.mockReset().mockResolvedValue({ id: "run" });
});

describe("runWaitWake", () => {
  const wake = (retry?: number) => withConvex(runWaitWake({ ...owner, ...(retry ? { retry } : {}) }));

  it.effect("starts a turn that names the due wait and what is still open", () => Effect.gen(function* () {
    yield* wake();
    const [params, turn] = fakes.startTurn.mock.calls[0]!;
    expect(params).toEqual({ projectId: "project-1", threadId: "thread-1" });
    expect(turn.message).toMatchObject({ role: "user", metadata: { wait: { waitIds: ["w1"] } } });
    expect(turn.message.parts[0].text).toContain("The timer you set for 10 minutes is up. Your note: Check the deploy");
    expect(turn.message.parts[0].text).toContain("Still waiting for:\n- build: Read the errors");
    expect(mutations).toEqual([]);
  }));

  it.effect("does nothing when no wait is due", () => Effect.gen(function* () {
    answer = { projectId: "project-1", waits: [timer], due: [] };
    yield* wake();
    answer = null;
    yield* wake();
    expect(fakes.startTurn).not.toHaveBeenCalled();
  }));

  it.effect.each(["AGENT_RUN_ACTIVE", "WAIT_WAKE_STALE"])("leaves the waits alone on %s", (code) => Effect.gen(function* () {
    fakes.startTurn.mockReturnValue(Effect.fail(new ApiError({ status: 409, code, message: "No." })));
    yield* wake();
    expect(mutations).toEqual([]);
    expect(fakes.wake).not.toHaveBeenCalled();
  }));

  it.effect("tries again later, then drops the wait and says why on the thread", () => Effect.gen(function* () {
    fakes.startTurn.mockReturnValue(Effect.fail(new ApiError({ status: 409, code: "HARNESS_KEY_MISSING", message: "Add a key." })));
    yield* wake();
    expect(fakes.wake).toHaveBeenCalledExactlyOnceWith({ ...owner, retry: 1 });
    expect(mutations.map(([name]) => name)).toEqual(["waits:restore"]);

    mutations.length = 0;
    yield* wake(MAX_WAIT_WAKE_RETRIES);
    expect(fakes.wake).toHaveBeenCalledOnce();
    expect(mutations.map(([name]) => name)).toEqual(["waits:restore", "threads:recordAgentRunIssue", "waits:cancel"]);
    expect(mutations[1]![1]).toMatchObject({ neverLaunched: true, issue: { message: "A wait is over, but this thread could not start a turn: Add a key." } });
    expect(mutations[2]![1]).toEqual({ threadId: "thread-1", waitIds: ["w1"] });
  }));
});

describe("waitWakeText", () => {
  it("says how a process ended", () => {
    const ended = (end: { at: number; exitCode?: number }) => waitWakeText([{ ...build, process: { ...build.process, ended: end } }], []);
    expect(ended({ at: 1, exitCode: 1 })).toContain("build ended with exit code 1. Read its output with process_logs.");
    expect(ended({ at: 1 })).toContain("build can no longer be found");
    expect(waitWakeText([build], [])).toContain("build is still running after 60 minutes, the most you allowed.");
  });
});

describe("checkProcessWait", () => {
  let processes: () => Promise<unknown[]>;
  let keptAwake = 0;
  const sandboxes = {
    connect: () => Effect.succeed({ keepAlive: Effect.sync(() => void (keptAwake += 1)), sdk: { processes: () => processes() } }),
  } as never;
  const check = (giveUp = false) => withConvex(checkProcessWait(owner, "w2", giveUp).pipe(Effect.provideService(Sandboxes, sandboxes)));

  beforeEach(() => {
    keptAwake = 0;
    processes = async () => [{ name: "build", status: "running", exitCode: null }];
  });

  it.effect("keeps the machine awake while the process runs", () => Effect.gen(function* () {
    expect(yield* check()).toBe("running");
    expect(keptAwake).toBe(1);
    expect(mutations).toEqual([]);
  }));

  it.effect("records the exit code when it ends, and none when it is gone", () => Effect.gen(function* () {
    processes = async () => [{ name: "build", status: "failed", exitCode: 2 }];
    expect(yield* check()).toBe("over");
    processes = async () => [];
    expect(yield* check()).toBe("over");
    expect(mutations.map(([, args]) => args)).toEqual([
      { threadId: "thread-1", waitId: "w2", exitCode: 2 },
      { threadId: "thread-1", waitId: "w2" },
    ]);
  }));

  it.effect("stops without touching the machine once the wait is canceled or due", () => Effect.gen(function* () {
    answer = { projectId: "project-1", waits: [timer], due: [] };
    expect(yield* check()).toBe("over");
    answer = { projectId: "project-1", waits: [build], due: [build] };
    expect(yield* check()).toBe("over");
    expect(keptAwake).toBe(0);
  }));

  it.effect("rides out an unreachable machine until told to give up", () => Effect.gen(function* () {
    processes = async () => Promise.reject(new Error("offline"));
    expect(yield* check()).toBe("unreachable");
    expect(mutations).toEqual([]);
    expect(yield* check(true)).toBe("over");
    expect(mutations.map(([name]) => name)).toEqual(["waits:processEnded"]);
  }));

  it.effect("gives up only after the machine stayed unreachable for every check in a row", () => Effect.promise(async () => {
    const results: Array<"running" | "unreachable"> = ["unreachable", "running", ...Array<"unreachable">(MAX_UNREACHABLE_CHECKS).fill("unreachable")];
    const asked: boolean[] = [];
    await watchProcessWait(async (giveUp) => {
      asked.push(giveUp);
      return giveUp ? "over" : results[asked.length - 1]!;
    }, async () => undefined);
    expect(asked).toEqual([...results.map(() => false), true]);
  }));
});

describe("the wait tools", () => {
  const session = { sdk: { processes: async () => [{ name: "build", status: "running", exitCode: null }, { name: "lint", status: "exited", exitCode: 0 }] } } as never;
  const grant = { threadId: "thread-1", assistantMessageId: "a1", persistenceToken: "token" };
  const port = makeWaitPort({ grant, owner: { authorId: "user-1" }, session });
  const calls: unknown[] = [];
  const agent = (action: () => Effect.Effect<unknown, unknown>) => AgentConvex.of({
    action: (_ref, args) => Effect.suspend(() => {
      calls.push(args);
      return action();
    }) as never,
  });
  const run = <A>(effect: Effect.Effect<A, unknown, AgentConvex>, action = () => Effect.succeed<unknown>({ waitId: "w9", dueAt: 600_000 }) as Effect.Effect<unknown, unknown>) =>
    effect.pipe(Effect.provideService(AgentConvex, agent(action)));

  beforeEach(() => void (calls.length = 0));

  it.effect("set a timer with the turn's grant and schedule the wake", () => Effect.gen(function* () {
    expect(yield* run(port.timer({ minutes: 10, note: "Check" }))).toContain("End your turn now");
    expect(calls).toEqual([{ ...grant, note: "Check", delayMs: 600_000 }]);
    expect(fakes.timer).toHaveBeenCalledExactlyOnceWith({ authorId: "user-1", threadId: "thread-1" }, 600_000);
  }));

  it.effect("wait only for a process that still runs", () => Effect.gen(function* () {
    expect(yield* run(port.process({ name: "lint", minutes: 5, note: "x" }))).toContain("already ended with exit code 0");
    const missing = yield* Effect.flip(run(port.process({ name: "nope", minutes: 5, note: "x" })));
    expect(String(missing)).toContain("no background process named nope");
    expect(calls).toEqual([]);
    yield* run(port.process({ name: "build", minutes: 5, note: "x" }));
    expect(calls).toMatchObject([{ processName: "build", delayMs: 300_000 }]);
    expect(fakes.process).toHaveBeenCalledExactlyOnceWith({ authorId: "user-1", threadId: "thread-1" }, "w9");
  }));

  it.effect("tell the model why a wait was refused", () => Effect.gen(function* () {
    const cause = new ConvexError({ code: "WAIT_LIMIT_REACHED", message: "This thread has resumed itself 20 times." });
    const refused = yield* Effect.flip(run(port.timer({ minutes: 1, note: "x" }), () => Effect.fail(new AgentConvexError({ message: "raw", cause }))));
    expect(refused).toMatchObject({ message: "This thread has resumed itself 20 times." });
    expect(fakes.timer).not.toHaveBeenCalled();
  }));
});

describe("sweepWaits", () => {
  it.effect("wakes what is due and restarts watchers, one thread's failure apart from the rest", () => Effect.gen(function* () {
    answer = [{ ...owner, due: true, watch: [] }, { ...owner, threadId: "thread-2", due: false, watch: ["w2"] }];
    fakes.wake.mockRejectedValue(new Error("down"));
    yield* withConvex(sweepWaits());
    expect(fakes.wake).toHaveBeenCalledExactlyOnceWith(owner);
    expect(fakes.process).toHaveBeenCalledExactlyOnceWith({ ...owner, threadId: "thread-2" }, "w2");
  }));
});
