import { it } from "@effect/vitest";
import { APICallError, jsonSchema, readUIMessageStream, tool, type UIMessage, type UIMessageChunk } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { Deferred, Duration, Effect, Fiber, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, vi } from "vite-plus/test";

import { memorySession, promptText, scriptedModel } from "../test/model";
import { buildConversation, conversationMessages, type Compaction } from "./conversation";
import { startAgentLoop, type AgentLoopOptions, type AgentTurn, type SteerClaim, type SteerMessage } from "./loop";
import { FirstRetryDelay } from "./model-error";
import { machineTools } from "./tools";

const machine = Effect.promise(() => memorySession({
  handlers: {
    echo: ({ args, stdout }) => {
      stdout(`${args.join(" ")}\n`);
      return 0;
    },
  },
}));
const tools = Effect.flatMap(machine, (session) => machineTools(session));

const ask = (text: string) => buildConversation({ history: [], request: { text }, partial: [] });

const start = (options: Partial<AgentLoopOptions> & Pick<AgentLoopOptions, "model">) =>
  startAgentLoop({ instructions: "Be brief.", conversation: ask("Go"), tools: {}, ...options }).pipe(
    Effect.provideService(FirstRetryDelay, Duration.millis(1)),
  );

const fileText = (session: Effect.Success<typeof machine>, path: string) =>
  Effect.map(Effect.promise(() => session.sdk.files.read(path, { as: "bytes" })), (bytes) => new TextDecoder().decode(bytes));

const apiError = (statusCode: number, message: string, responseHeaders?: Record<string, string>) =>
  new APICallError({ message, statusCode, url: "https://provider.test", requestBodyValues: {}, ...(responseHeaders ? { responseHeaders } : {}) });

const types = (turn: AgentTurn) => turn.recorder.parts.map((part) => part.type);
const echo = (id: string, text: string, inputTokens?: number) =>
  ({ tool: "bash", id, input: { command: `echo ${text}` }, ...(inputTokens ? { inputTokens } : {}) });

describe("startAgentLoop", () => {
  it.live("runs the model's tool calls on the machine and feeds the results back until it replies", () => Effect.gen(function* () {
    const session = yield* machine;
    const model = scriptedModel(
      { tool: "write", id: "call-1", input: { path: "notes.txt", content: "hello\n" } },
      echo("call-2", "done"),
      { text: "Wrote notes.txt." },
    );
    const turn = yield* start({ model: { model }, tools: yield* machineTools(session) });

    expect(yield* turn.end).toEqual({ status: "finished", reply: "Wrote notes.txt." });
    expect(yield* fileText(session, "/workspace/notes.txt")).toBe("hello\n");
    expect(promptText(model, 1)).toContain("notes.txt");
    expect(promptText(model, 2)).toContain("done");
    expect(yield* turn.usage).toMatchObject({ modelCalls: 3, inputTokens: 300, outputTokens: 60, cachedInputTokens: 120, contextTokens: 120 });
  }));

  it.live("ends the turn after a finishing tool succeeds, and goes on when it fails", () => Effect.gen(function* () {
    let calls = 0;
    const askUser = tool({
      inputSchema: jsonSchema<object>({ type: "object", properties: {} }),
      execute: async () => {
        calls += 1;
        if (calls === 1) throw new Error("Give two options.");
        return "Asked.";
      },
    });
    const model = scriptedModel(
      { tool: "ask_user", id: "call-1", input: {} },
      { tool: "ask_user", id: "call-2", input: {} },
      { text: "Never reached." },
    );
    const turn = yield* start({ model: { model }, tools: { ask_user: askUser }, finishAfter: ["ask_user"] });

    expect(yield* turn.end).toEqual({ status: "finished", reply: "" });
    expect(model.doStreamCalls).toHaveLength(2);
    expect(promptText(model, 1)).toContain("Give two options.");
  }));

  it.live("streams the same message that it records", () => Effect.gen(function* () {
    const turn = yield* start({ model: { model: scriptedModel(echo("call-1", "one"), { text: "Done." }) }, tools: yield* tools });
    const read = yield* Effect.promise(async () => {
      let last: UIMessage | undefined;
      for await (const message of readUIMessageStream({ stream: Stream.toReadableStream(turn.stream) })) last = message;
      return last;
    });

    expect(types(turn)).toEqual(["step-start", "tool-bash", "step-start", "text"]);
    expect(JSON.parse(JSON.stringify(read?.parts))).toEqual(JSON.parse(JSON.stringify(turn.recorder.parts)));
  }));

  it.live("keeps reasoning provider metadata inside the active model loop while stripping it from recorded parts and the UI stream", () => Effect.gen(function* () {
    const usage = {
      inputTokens: { total: 100, noCache: 60, cacheRead: 40, cacheWrite: 0 },
      outputTokens: { total: 20, text: 10, reasoning: 10 },
    };
    type StreamResult = Extract<NonNullable<ConstructorParameters<typeof MockLanguageModelV4>[0]>["doStream"], readonly unknown[]>[number];
    type StreamPart = StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;
    const steps: StreamResult[] = [
      {
        stream: convertArrayToReadableStream<StreamPart>([
          { type: "stream-start", warnings: [] },
          { type: "reasoning-start", id: "0" },
          { type: "reasoning-delta", id: "0", delta: "Planning." },
          {
            type: "reasoning-delta",
            id: "0",
            delta: "",
            providerMetadata: { anthropic: { signature: "sig_secret_123" } },
          },
          { type: "reasoning-end", id: "0" },
          {
            type: "reasoning-start",
            id: "rs_1:0",
            providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: null } },
          },
          {
            type: "reasoning-delta",
            id: "rs_1:0",
            delta: "Checking.",
            providerMetadata: { openai: { itemId: "rs_1" } },
          },
          {
            type: "reasoning-end",
            id: "rs_1:0",
            providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: "enc_blob_456" } },
          },
          { type: "tool-input-start", id: "call-1", toolName: "bash" },
          { type: "tool-input-delta", id: "call-1", delta: "{\"command\":\"echo hi\"}" },
          { type: "tool-input-end", id: "call-1" },
          { type: "tool-call", toolCallId: "call-1", toolName: "bash", input: "{\"command\":\"echo hi\"}" },
          { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage },
        ]),
      },
      {
        stream: convertArrayToReadableStream<StreamPart>([
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "msg_1", providerMetadata: { openai: { itemId: "msg_1", phase: "final_answer" } } },
          { type: "text-delta", id: "msg_1", delta: "Done." },
          { type: "text-end", id: "msg_1", providerMetadata: { openai: { itemId: "msg_1", phase: "final_answer" } } },
          { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage },
        ]),
      },
    ];
    let stepIndex = 0;
    const model = new MockLanguageModelV4({ doStream: async () => steps[stepIndex++]! });
    const turn = yield* start({ model: { model }, tools: yield* tools });
    const chunks: UIMessageChunk[] = [];
    yield* turn.stream.pipe(Stream.runForEach((chunk) => Effect.sync(() => void chunks.push(chunk))));
    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done." });

    const secondPrompt = JSON.stringify(model.doStreamCalls[1]?.prompt);
    expect(secondPrompt).toContain("enc_blob_456");
    expect(secondPrompt).toContain("sig_secret_123");

    expect(JSON.stringify(turn.recorder.parts)).not.toContain("enc_blob_456");
    expect(JSON.stringify(turn.recorder.parts)).not.toContain("sig_secret_123");
    expect(JSON.stringify(chunks)).not.toContain("enc_blob_456");
    expect(JSON.stringify(chunks)).not.toContain("sig_secret_123");
    expect(chunks.filter((chunk) => chunk.type === "reasoning-delta")).toEqual([
      { type: "reasoning-delta", id: "0", delta: "Planning." },
      { type: "reasoning-delta", id: "rs_1:0", delta: "Checking." },
    ]);
    expect(turn.recorder.parts).toContainEqual({ type: "reasoning", text: "Planning.", state: "done" });
    expect(turn.recorder.parts).toContainEqual({ type: "reasoning", text: "Checking.", state: "done" });
    expect(turn.recorder.parts).toContainEqual({
      type: "text",
      text: "Done.",
      state: "done",
      providerMetadata: { openai: { itemId: "msg_1", phase: "final_answer" } },
    });
  }));

  it.live("only ever adds to the conversation it has sent, so reasoning and the prompt cache stay valid", () => Effect.gen(function* () {
    const model = scriptedModel(...Array.from({ length: 6 }, (_, index) => echo(`call-${index}`, `marker-${index}`)), { text: "Done." });
    const turn = yield* start({ model: { model }, tools: yield* tools });
    yield* turn.end;

    const prompts = model.doStreamCalls.map((call) => JSON.stringify(call.prompt).slice(0, -1));
    prompts.slice(1).forEach((prompt, index) => expect(prompt.startsWith(prompts[index]!)).toBe(true));
  }));

  it.live("meters a model call as soon as it replies, while its tool still runs", () => Effect.gen(function* () {
    const metered: Array<number | undefined> = [];
    const meteredWhenToolRan: number[] = [];
    const model = scriptedModel({ tool: "slow", id: "call-1", input: {} }, { text: "Done." });
    const turn = yield* start({
      model: { model, onUsage: ({ inputTokens }) => Effect.sync(() => void metered.push(inputTokens)) },
      tools: {
        slow: tool({
          inputSchema: jsonSchema<object>({ type: "object" }),
          execute: async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
            meteredWhenToolRan.push(metered.length);
            return "ok";
          },
        }),
      },
    });
    yield* turn.end;

    expect(meteredWhenToolRan).toEqual([1]);
    expect(metered).toEqual([100, 100]);
  }));

  it.live("stops at a step boundary when its time is up, so a new worker can continue", () => Effect.gen(function* () {
    const model = scriptedModel(echo("call-1", "one"), { text: "never asked" });
    const turn = yield* start({ model: { model }, tools: yield* tools, stopAt: Date.now() - 1 });
    expect(yield* turn.end).toMatchObject({ status: "out-of-time" });
    expect(model.doStreamCalls).toHaveLength(1);
  }));

  it.live("stops at its step limit", () => Effect.gen(function* () {
    const turn = yield* start({ model: { model: scriptedModel(echo("call-1", "one")) }, tools: yield* tools, maxSteps: 1 });
    expect(yield* Effect.flip(turn.end)).toMatchObject({ _tag: "StepLimitReached", message: expect.stringContaining("1 steps") });
  }));

  it.live("sends the instructions with the model's cache settings and the model's own options", () => Effect.gen(function* () {
    const model = scriptedModel({ text: "Done." });
    const turn = yield* start({
      model: {
        model,
        providerOptions: { anthropic: { effort: "high" } },
        instructionOptions: { anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } } },
      },
    });
    yield* turn.end;
    const call = model.doStreamCalls[0]!;
    expect(call.prompt[0]).toMatchObject({ role: "system", content: "Be brief.", providerOptions: { anthropic: { cacheControl: { ttl: "1h" } } } });
    expect(call.providerOptions).toMatchObject({ anthropic: { effort: "high" } });
  }));

  it.live("aborts the model call and the running tool when the turn is stopped", () => Effect.gen(function* () {
    let aborted = false;
    const slow = tool({
      inputSchema: jsonSchema<object>({ type: "object" }),
      execute: (_input, { abortSignal }) => new Promise<string>((resolve) => {
        abortSignal?.addEventListener("abort", () => {
          aborted = true;
          resolve("stopped");
        });
      }),
    });
    const turn = yield* start({ model: { model: scriptedModel({ tool: "slow", id: "call-1", input: {} }) }, tools: { slow } });
    yield* turn.stream.pipe(Stream.takeUntil((chunk) => chunk.type === "tool-input-available"), Stream.runDrain);
    yield* turn.stop;

    expect(aborted).toBe(true);
    expect(turn.recorder.parts.at(-1)).toMatchObject({ type: "tool-slow", state: "input-available" });
  }));
});

describe("steering", () => {
  const message = (id: string, text: string): SteerMessage => ({ data: { id, text, files: [] } });

  function inbox(...arrivals: SteerMessage[][]) {
    const claims: SteerClaim[] = [];
    const waiting = new Map<string, SteerMessage>();
    let boundary = 0;
    return {
      claims,
      waiting,
      steering: {
        waiting: Effect.sync(() => {
          for (const arrived of arrivals[boundary] ?? []) waiting.set(arrived.data.id, arrived);
          boundary += 1;
          return [...waiting.values()];
        }),
        claim: (claim: SteerClaim) => Effect.suspend(() => {
          claims.push(claim);
          return claim.ids.every((id) => waiting.delete(id)) ? Effect.as(claim.record, true) : Effect.succeed(false);
        }),
      },
    };
  }

  it.live("delivers a message at the next step without stopping the turn, and only adds to what it already sent", () => Effect.gen(function* () {
    const box = inbox([], [message("s1", "Use tabs instead")], [], []);
    const model = scriptedModel(echo("call-1", "one"), echo("call-2", "two"), { text: "Done with tabs." });
    const turn = yield* start({ model: { model }, tools: yield* tools, steering: box.steering });

    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done with tabs." });
    expect(types(turn)).toEqual(["step-start", "tool-bash", "data-steer", "step-start", "tool-bash", "step-start", "text"]);
    expect(promptText(model, 0)).not.toContain("Use tabs instead");
    expect(promptText(model, 2)!.split("Use tabs instead")).toHaveLength(2);
    const prompts = model.doStreamCalls.map((call) => JSON.stringify(call.prompt));
    expect(model.doStreamCalls[1]!.prompt.at(-1)).toMatchObject({ role: "user", content: [{ type: "text", text: "Use tabs instead" }] });
    prompts.slice(1).forEach((prompt, index) => expect(prompt.startsWith(prompts[index]!.slice(0, -1))).toBe(true));
    expect(box.claims).toHaveLength(1);
    expect(box.claims[0]).toMatchObject({ ids: ["s1"], usage: { modelCalls: 1 } });
    expect(box.claims[0]!.parts.map((part) => part.type)).toEqual(["step-start", "tool-bash", "data-steer"]);
  }));

  it.live("ends at a question and leaves a waiting message for the next turn", () => Effect.gen(function* () {
    const box = inbox([], [message("s1", "Also add a test")]);
    const asked = tool({ inputSchema: jsonSchema({ type: "object" }), execute: async () => "Asked." });
    const model = scriptedModel({ tool: "ask_user", id: "call-1", input: {} }, { text: "Never reached." });
    const turn = yield* start({ model: { model }, tools: { ask_user: asked }, finishAfter: ["ask_user"], steering: box.steering });

    expect(yield* turn.end).toMatchObject({ status: "finished" });
    expect(model.doStreamCalls).toHaveLength(1);
    expect(box.claims).toEqual([]);
  }));

  it.live("goes on when a message arrives as the model ends its turn, and replies to that message", () => Effect.gen(function* () {
    const box = inbox([], [message("s1", "Also add a test")]);
    const model = scriptedModel({ text: "Fixed." }, { text: "Added the test." });
    const turn = yield* start({ model: { model }, steering: box.steering });

    expect(yield* turn.end).toEqual({ status: "finished", reply: "Added the test." });
    expect(types(turn)).toEqual(["step-start", "text", "data-steer", "step-start", "text"]);
    expect(model.doStreamCalls[1]!.prompt.slice(-2).map(({ role }) => role)).toEqual(["assistant", "user"]);
  }));

  it.live("shows the model a message that arrived before its first step, with its image", () => Effect.gen(function* () {
    const image = { type: "file" as const, mediaType: "image/png", data: new Uint8Array(8) };
    const box = inbox([{ ...message("s1", "Match this"), files: [image] }]);
    const model = scriptedModel({ text: "Done." });
    yield* (yield* start({ model: { model }, steering: box.steering })).end;
    expect(promptText(model, 0)).toContain("Match this");
    expect(promptText(model, 0)).toContain("image/png");
  }));

  it.live("leaves out a message the user took back before the claim, and one it already has", () => Effect.gen(function* () {
    const partial = [{ type: "step-start" as const }, { type: "data-steer" as const, data: message("old", "Old").data }];
    const model = scriptedModel({ text: "Done." });
    const claimed: string[][] = [];
    const turn = yield* start({
      model: { model },
      partial,
      conversation: buildConversation({ history: [], request: { text: "Go" }, partial }),
      steering: {
        waiting: Effect.succeed([message("old", "Old"), message("gone", "Taken back")]),
        claim: ({ ids }) => Effect.sync(() => void claimed.push([...ids])).pipe(Effect.as(false)),
      },
    });

    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done." });
    expect(claimed).toEqual([["gone"], ["gone"]]);
    expect(promptText(model, 0)).not.toContain("Taken back");
    expect(promptText(model, 0)!.split("Old")).toHaveLength(2);
  }));

  it.live("records a claimed message even when the turn is stopped during the claim", () => Effect.gen(function* () {
    const claiming = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const turn = yield* start({
      model: { model: scriptedModel({ text: "never asked" }) },
      steering: {
        waiting: Effect.succeed([message("s1", "Use tabs")]),
        claim: ({ record }) => Deferred.succeed(claiming, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.andThen(record), Effect.as(true)),
      },
    });
    yield* Deferred.await(claiming);
    const stopping = yield* Effect.forkChild(turn.stop);
    yield* Effect.sleep(10);
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(stopping);
    expect(types(turn)).toEqual(["data-steer"]);
  }));

  it.live("keeps the message and the steps after it through a summary the next worker rebuilds from", () => Effect.gen(function* () {
    const big = "x".repeat(90_000);
    const box = inbox([], [], [message("s1", "Use tabs instead")]);
    const model = scriptedModel(echo("call-1", big), echo("call-2", "two", 190_000), { text: "The summary." }, { text: "Done." });
    const turn = yield* start({ model: { model }, tools: yield* tools, steering: box.steering });
    yield* turn.end;

    expect(promptText(model, 3)).toContain("Use tabs instead");
    const parts = turn.recorder.parts;
    const atSummary = parts.slice(0, parts.findIndex((part) => part.type === "data-compaction") + 1);
    const rebuilt = conversationMessages(buildConversation({ history: [], request: { text: "Go" }, partial: atSummary }));
    expect(rebuilt.map((sent) => sent.role)).toEqual([...model.doStreamCalls[3]!.prompt.slice(1).map(({ role }) => role), "user"]);
    expect(JSON.stringify(rebuilt).split("Use tabs instead")).toHaveLength(2);
  }));
});

describe("provider failures", () => {
  it.effect("asks again when the model never answers", () => Effect.gen(function* () {
    const model = scriptedModel({ text: "Done." });
    const answer = model.doStream;
    let calls = 0;
    const asked = yield* Deferred.make<void>();
    model.doStream = ({ abortSignal, ...call }) => {
      calls += 1;
      if (calls > 1) return answer.call(model, call);
      Effect.runSync(Deferred.succeed(asked, undefined));
      return new Promise((_, reject) => abortSignal?.addEventListener("abort", () => reject(abortSignal.reason as Error)));
    };
    const turn = yield* start({ model: { model } });
    yield* Deferred.await(asked);
    yield* TestClock.adjust("10 minutes");
    yield* Effect.promise(() => vi.waitFor(() => expect(calls).toBe(2), { interval: 5 }).catch(() => undefined)).pipe(
      Effect.raceFirst(Effect.forever(Effect.andThen(TestClock.adjust("1 second"), Effect.yieldNow))),
    );
    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done." });
  }));

  it.live("hands the turn over instead of asking again once its time is up", () => Effect.gen(function* () {
    const model = scriptedModel(echo("call-1", "one"), { error: apiError(529, "Overloaded", { "retry-after-ms": "30000" }) });
    const turn = yield* start({ model: { model }, tools: yield* tools, stopAt: Date.now() + 5_000 });
    expect(yield* turn.end).toMatchObject({ status: "out-of-time" });
    expect(model.doStreamCalls).toHaveLength(2);
  }));

  it.live("asks again after a temporary failure, without a trace in the reply", () => Effect.gen(function* () {
    const model = scriptedModel({ error: apiError(529, "Overloaded") }, { error: new Error("socket hang up") }, { text: "Done." });
    const turn = yield* start({ model: { model } });

    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done." });
    expect(promptText(model, 2)).toBe(promptText(model, 0));
    expect(types(turn)).toEqual(["step-start", "text"]);
  }));

  it.live("gives up after five retries", () => Effect.gen(function* () {
    const model = scriptedModel(...Array.from({ length: 6 }, () => ({ error: apiError(503, "Service unavailable") })));
    const turn = yield* start({ model: { model } });
    expect(yield* Effect.flip(turn.end)).toMatchObject({ _tag: "ModelError", reason: { _tag: "ModelUnavailable", message: "Service unavailable" } });
    expect(model.doStreamCalls).toHaveLength(6);
  }));

  it.live("does not retry a failure that a retry cannot fix", () => Effect.gen(function* () {
    for (const error of [new Error("invalid x-api-key"), apiError(400, "messages: invalid"), apiError(429, "You exceeded your current quota, please check your plan and billing details.")]) {
      const model = scriptedModel({ error });
      const turn = yield* start({ model: { model } });
      expect(yield* Effect.flip(turn.end)).toMatchObject({ _tag: "ModelError", reason: { _tag: "ModelRejected", cause: error } });
      expect(model.doStreamCalls).toHaveLength(1);
    }
  }));

  it.live("keeps a reply that was lost halfway and asks the model to continue it", () => Effect.gen(function* () {
    const model = scriptedModel({ text: "The bug is in", then: new Error("terminated") }, { text: " parse.js." });
    const turn = yield* start({ model: { model } });

    expect(yield* turn.end).toEqual({ status: "finished", reply: "The bug is in parse.js." });
    expect(promptText(model, 1)).toContain("The bug is in");
    expect(promptText(model, 1)).toContain("connection to the model was lost");
    expect(turn.recorder.parts).toMatchObject([
      { type: "step-start" }, { type: "text", text: "The bug is in", state: "done" },
      { type: "step-start" }, { type: "text", text: " parse.js.", state: "done" },
    ]);
  }));

  it.live("does not run a call from a cut-off reply, and tells the model to send it again", () => Effect.gen(function* () {
    const session = yield* machine;
    const model = scriptedModel(
      { tool: "write", id: "call-1", input: { path: "big.txt", content: "half" }, cutOff: true },
      { tool: "write", id: "call-2", input: { path: "big.txt", content: "whole" } },
      { text: "Done." },
    );
    const turn = yield* start({ model: { model }, tools: yield* machineTools(session) });

    expect(yield* turn.end).toMatchObject({ status: "finished" });
    expect(promptText(model, 1)).toContain("write was not run: the reply reached its output limit");
    expect(turn.recorder.parts[1]).toMatchObject({ type: "tool-write", state: "output-error" });
    expect(yield* fileText(session, "/workspace/big.txt")).toBe("whole");
  }));

  it.live("returns a reply that took several requests as one", () => Effect.gen(function* () {
    const model = scriptedModel(echo("call-1", "one"), { text: "{\"summary\":", cutOff: true }, { text: "\"Looks right\"}" });
    const turn = yield* start({ model: { model }, tools: yield* tools });
    expect(yield* turn.end).toEqual({ status: "finished", reply: "{\"summary\":\"Looks right\"}" });
  }));

  it.live("fails a turn whose replies keep being cut off", () => Effect.gen(function* () {
    const turn = yield* start({ model: { model: scriptedModel(...Array.from({ length: 4 }, () => ({ text: "I will", cutOff: true }))) } });
    expect(yield* Effect.flip(turn.end)).toMatchObject({ _tag: "ReplyStopped", message: expect.stringContaining("output limit") });
  }));
});

describe("compaction", () => {
  const markers = (turn: AgentTurn) =>
    turn.recorder.parts.flatMap((part) => part.type === "data-compaction" ? [(part as unknown as { data: Compaction }).data] : []);

  it.live("replaces the older conversation with a summary once the context is large, and keeps recent steps word for word", () => Effect.gen(function* () {
    const big = "x".repeat(30_000);
    const model = scriptedModel(
      { tool: "write", id: "call-0", input: { path: "a.txt", content: "a\n" } },
      echo("call-1", `one-${big}`),
      echo("call-2", `two-${big}`),
      echo("call-3", `three-${big}`, 190_000),
      { text: "## Goal\nFinish the note." },
      { text: "Done." },
    );
    const turn = yield* start({ model: { model }, tools: yield* tools, conversation: ask("Write the note exactly") });

    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done." });
    const summarizing = model.doStreamCalls[4]!;
    expect(summarizing.tools).toBeUndefined();
    expect(promptText(model, 4)).toContain("[User]: Write the note exactly");
    expect(promptText(model, 4)).toContain("[Assistant tool calls]: write(path=");
    expect(promptText(model, 4)).not.toContain("three-");
    const after = promptText(model, 5);
    expect(after).toContain("Finish the note.");
    expect(after).toContain("Write the note exactly");
    expect(after).toContain("<modified-files>\\na.txt");
    expect(after).toContain("three-");
    expect(after).not.toContain("one-x");
    expect(markers(turn)).toMatchObject([{ kept: 1, modifiedFiles: ["a.txt"], request: "Write the note exactly" }]);
    expect(yield* turn.usage).toMatchObject({ modelCalls: 5, inputTokens: 190_000 + 500 });
  }));

  it.live("builds on the previous summary when it compacts again", () => Effect.gen(function* () {
    const big = "x".repeat(90_000);
    const model = scriptedModel(
      echo("call-1", big),
      echo("call-2", big, 190_000),
      { text: "First summary." },
      echo("call-3", big, 190_000),
      { text: "Second summary." },
      { text: "Done." },
    );
    const turn = yield* start({ model: { model }, tools: yield* tools });

    expect(yield* turn.end).toMatchObject({ status: "finished" });
    expect(promptText(model, 4)).toContain("<previous-summary>\\nFirst summary.");
    expect(promptText(model, 5)).toContain("Second summary.");
    expect(promptText(model, 5)).not.toContain("First summary.");
  }));

  it.live("compacts and asks again when the provider says the conversation is too long", () => Effect.gen(function* () {
    const model = scriptedModel(
      echo("call-1", "x".repeat(90_000)),
      echo("call-2", "two"),
      { error: apiError(400, "prompt is too long: 213462 tokens > 200000 maximum") },
      { text: "The summary." },
      { text: "Done." },
    );
    const turn = yield* start({ model: { model }, tools: yield* tools });
    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done." });
    expect(promptText(model, 4)).toContain("The summary.");
  }));

  it.live("asks for a summary of less when the conversation does not fit the summary request either", () => Effect.gen(function* () {
    const tooLong = { error: apiError(400, "prompt is too long") };
    const history = Array.from({ length: 300 }, (_, index): UIMessage => ({ id: `u${index}`, role: "user", parts: [{ type: "text", text: "x".repeat(2_000) }] }));
    const conversation = buildConversation({ history, request: { text: "Go" }, partial: [] });
    const model = scriptedModel(tooLong, tooLong, { text: "The summary." }, { text: "Done." });
    const turn = yield* start({ model: { model }, conversation });
    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done." });
    expect(promptText(model, 2)!.length).toBeLessThan(promptText(model, 1)!.length * 0.6);
  }));

  it.live("tells the user why a summary it needed failed", () => Effect.gen(function* () {
    const model = scriptedModel(echo("call-1", "x".repeat(90_000)), echo("call-2", "two"), { error: apiError(413, "too large") }, { error: new Error("invalid x-api-key") });
    const turn = yield* start({ model: { model }, tools: yield* tools });
    expect(yield* Effect.flip(turn.end)).toMatchObject({ _tag: "ModelError", message: "invalid x-api-key" });
  }));

  it.live("keeps only the last image when it compacts", () => Effect.gen(function* () {
    const shot = tool({
      inputSchema: jsonSchema<object>({ type: "object" }),
      execute: async () => ({ ok: true, text: "Image shot.png" }),
      toModelOutput: ({ toolCallId }) => ({
        type: "content",
        value: [{ type: "text", text: `Image ${toolCallId}` }, { type: "file", mediaType: "image/png", data: { type: "data", data: new Uint8Array(8) } }],
      }),
    });
    const take = (id: string) => ({ tool: "shot", id, input: {} });
    const conversation = buildConversation({ history: [{ id: "u0", role: "user", parts: [{ type: "text", text: "x".repeat(90_000) }] }], request: { text: "Go" }, partial: [] });
    const model = scriptedModel(take("one"), take("two"), { error: apiError(413, "Request too large") }, { text: "The summary." }, { text: "Done." });
    const turn = yield* start({ model: { model }, tools: { shot }, conversation });
    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done." });
    expect(promptText(model, 2)!.split("image/png")).toHaveLength(3);
    expect(promptText(model, 4)!.split("image/png")).toHaveLength(2);
    expect(promptText(model, 4)).toContain("Image one");
  }));

  it.live("carries on with the whole conversation when a summary fails", () => Effect.gen(function* () {
    const big = "x".repeat(90_000);
    const model = scriptedModel(echo("call-1", big), echo("call-2", big, 190_000), { error: new Error("invalid request") }, { text: "Done." });
    const turn = yield* start({ model: { model }, tools: yield* tools });
    expect(yield* turn.end).toEqual({ status: "finished", reply: "Done." });
    expect(markers(turn)).toEqual([]);
  }));

  it.live("compacts earlier for a model with a small context window", () => Effect.gen(function* () {
    const big = "x".repeat(40_000);
    const model = scriptedModel(echo("call-1", big), echo("call-2", big, 50_000), { text: "Small summary." }, { text: "Done." });
    const turn = yield* start({ model: { model, inputLimit: 64_000 }, tools: yield* tools });
    yield* turn.end;
    expect(markers(turn)).toHaveLength(1);
  }));
});
