import { vi } from "vite-plus/test";

const fakes = vi.hoisted(() => ({
  startTurn: vi.fn(),
  trigger: vi.fn(),
}));

vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("#/lib/agent-turn-start-server", () => ({ startThreadAgentTurn: fakes.startTurn }));
vi.mock("#/lib/autopilot-server", () => ({ asOwner: () => (effect: unknown) => effect }));
vi.mock("#/lib/prompt-queue-trigger", () => ({ triggerPromptQueue: fakes.trigger }));

import { describe, expect, it } from "@effect/vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { Effect } from "effect";
import { beforeEach } from "vite-plus/test";

import { ApiError } from "./api-route-server";
import { ConvexServer } from "./convex-server";
import { MAX_PROMPT_QUEUE_RETRIES, sendQueuedPrompt } from "./prompt-queue-server";

const file = { type: "file", mediaType: "image/png", filename: "bug.png", url: "https://r2.test/bug.png" };
const context = { id: "c1", file: "src/a.ts", start: 1, end: 1, side: "additions", endSide: "additions", content: "const a = 1;" };
const queued = {
  promptId: "prompt-1", threadId: "thread-1", projectId: "project-1", authorId: "user-1",
  text: "Then add tests", files: [file], contexts: [context], model: { provider: "anthropic", model: "claude-opus-5-5" },
};

let next: unknown;
let failed: "marked" | "sent" | "gone";
const mutations: Array<[string, Record<string, unknown>]> = [];

const convex = {
  query: () => Effect.sync(() => Array.isArray(next) ? next.shift() ?? null : next),
  mutation: (ref: FunctionReference<"mutation">, args: Record<string, unknown>) => Effect.sync(() => {
    mutations.push([getFunctionName(ref), args]);
    return failed;
  }),
} as never;

const wake = { threadId: "thread-1", authorId: "user-1" };
const send = (retry?: number) => sendQueuedPrompt({ ...wake, ...(retry ? { retry } : {}) }).pipe(
  Effect.provideService(ConvexServer, convex),
) as Effect.Effect<void, unknown>;

const refuseWith = (code: string, message = "Refused.") =>
  fakes.startTurn.mockReturnValue(Effect.fail(new ApiError({ status: 409, code, message })));

beforeEach(() => {
  next = queued;
  failed = "marked";
  mutations.length = 0;
  fakes.startTurn.mockReset().mockReturnValue(Effect.succeed({ runId: "run-1" }));
  fakes.trigger.mockReset().mockResolvedValue({ id: "run-queue" });
});

describe("sendQueuedPrompt", () => {
  it.effect("starts a turn with the message, its files, its code and its model, under the queued id", () => Effect.gen(function* () {
    yield* send();
    expect(fakes.startTurn).toHaveBeenCalledExactlyOnceWith({ projectId: "project-1", threadId: "thread-1" }, {
      provider: "anthropic",
      model: "claude-opus-5-5",
      message: {
        id: "prompt-1",
        role: "user",
        parts: [file, { type: "text", text: 'Then add tests\n\n<code_context path="src/a.ts" lines="1" side="additions">\nconst a = 1;\n</code_context>' }],
      },
      fromQueue: true,
    });
    expect(mutations).toEqual([]);
  }));

  it.effect("does nothing when no message is ready to send", () => Effect.gen(function* () {
    next = null;
    yield* send();
    expect(fakes.startTurn).not.toHaveBeenCalled();
  }));

  it.effect("leaves the message alone when a run is active", () => Effect.gen(function* () {
    refuseWith("AGENT_RUN_ACTIVE");
    yield* send();
    expect(mutations).toEqual([]);
    expect(fakes.trigger).not.toHaveBeenCalled();
  }));

  it.effect("goes on to the next message when one is taken back while it is being sent", () => Effect.gen(function* () {
    next = [queued, { ...queued, promptId: "prompt-2" }, { ...queued, promptId: "prompt-3" }];
    failed = "gone";
    fakes.startTurn
      .mockReturnValueOnce(Effect.fail(new ApiError({ status: 409, code: "QUEUED_PROMPT_GONE", message: "Gone." })))
      .mockReturnValueOnce(Effect.fail(new ApiError({ status: 500, code: "SANDBOX_FAILED", message: "No machine." })));
    yield* send();
    expect(fakes.startTurn.mock.calls.map(([, turn]) => turn.message.id)).toEqual(["prompt-1", "prompt-2", "prompt-3"]);
    expect(mutations.map(([name]) => name)).toEqual(["promptQueue:markFailed"]);
  }));

  it.effect("fails when Convex cannot be reached, so the task runs again", () => Effect.gen(function* () {
    const unreachable = { query: () => Effect.fail(new Error("offline")), mutation: () => Effect.void } as never;
    const exit = yield* Effect.exit(sendQueuedPrompt(wake).pipe(Effect.provideService(ConvexServer, unreachable)) as Effect.Effect<void, unknown>);
    expect(exit._tag).toBe("Failure");
  }));

  it.effect("tries again later while a git operation runs, and gives up with the reason in the end", () => Effect.gen(function* () {
    refuseWith("GIT_OPERATION_ACTIVE", "A git operation is running.");
    yield* send();
    expect(fakes.trigger).toHaveBeenCalledExactlyOnceWith({ ...wake, retry: 1 });
    expect(mutations).toEqual([]);

    yield* send(MAX_PROMPT_QUEUE_RETRIES);
    expect(fakes.trigger).toHaveBeenCalledOnce();
    expect(mutations).toEqual([["promptQueue:markFailed", { threadId: "thread-1", promptId: "prompt-1", error: "A git operation is running." }]]);
  }));

  it.effect("shows the failure on the thread when the message already left the queue", () => Effect.gen(function* () {
    failed = "sent";
    refuseWith("HARNESS_KEY_MISSING", "Add an Anthropic key.");
    yield* send();
    expect(mutations.map(([name]) => name)).toEqual(["promptQueue:markFailed", "threads:recordAgentRunIssue"]);
    expect(mutations[1]?.[1]).toMatchObject({ threadId: "thread-1", neverLaunched: true, issue: { message: "Add an Anthropic key." } });
  }));
});
