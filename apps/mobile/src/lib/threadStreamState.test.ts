import { RunStreamBadStatus, RunStreamError, RunStreamReadFailed } from "@kael/shared/run-stream";
import { describe, expect, it } from "vite-plus/test";

import {
  reconcileThreadMessages,
  shouldReconnectAfterStreamError,
  type ThreadDisplayMessage,
  withSteersInPlace,
} from "./threadStreamState";

const user = (messageId: string): ThreadDisplayMessage => ({
  messageId,
  role: "user",
  parts: [{ type: "text", text: messageId }],
});

const assistant = (parts: ThreadDisplayMessage["parts"]): ThreadDisplayMessage => ({
  messageId: "assistant-1",
  role: "assistant",
  parts,
});

describe("reconcileThreadMessages", () => {
  it("deduplicates an optimistic user message once it persists", () => {
    const persisted = [user("user-1")];
    expect(reconcileThreadMessages({
      persistedMessages: persisted,
      optimisticUserMessage: user("user-1"),
      streamingAssistantMessage: null,
      allowPersistedPartRemoval: false,
    })).toEqual(persisted);
  });

  it("merges a live assistant into its persisted placeholder", () => {
    const persistedAssistant = { ...assistant([]), metadata: { saved: true } };
    const streamingAssistant = assistant([
      { type: "reasoning", text: "Inspecting", state: "streaming" },
    ]);
    const result = reconcileThreadMessages({
      persistedMessages: [user("user-1"), persistedAssistant],
      optimisticUserMessage: null,
      streamingAssistantMessage: streamingAssistant,
      allowPersistedPartRemoval: false,
    });

    expect(result).toHaveLength(2);
    expect(result[1]?.parts).toEqual(streamingAssistant.parts);
    expect(result[1]?.metadata).toEqual({ saved: true });
  });

  it("shows a sandbox command's final result over its streamed preview", () => {
    const tool = { type: "dynamic-tool" as const, toolName: "bash", toolCallId: "tool-1", input: { command: "pnpm test" } };
    const persistedAssistant = assistant([{ ...tool, state: "output-available", output: "OK exit=0 1.0s\noutput:\ndone" }]);
    const result = reconcileThreadMessages({
      persistedMessages: [persistedAssistant],
      optimisticUserMessage: null,
      streamingAssistantMessage: assistant([
        { ...tool, state: "output-available", preliminary: true, output: { text: "partial" } },
      ]),
      allowPersistedPartRemoval: false,
    });

    expect(result[0]?.parts).toBe(persistedAssistant.parts);
  });
});

describe("withSteersInPlace", () => {
  it("shows a message sent during the turn between the two parts of the reply", () => {
    const text = (value: string) => ({ type: "text" as const, text: value });
    const reply = { ...assistant([text("Looking."), { type: "data-steer", data: { id: "s1", text: "Use tabs", files: [] } }, text("Done.")]), metadata: { saved: true } };
    const shown = withSteersInPlace([user("user-1"), reply]);
    expect(shown.map(({ role, parts }) => [role, parts])).toEqual([
      ["user", user("user-1").parts], ["assistant", [text("Looking.")]], ["user", [text("Use tabs")]], ["assistant", [text("Done.")]],
    ]);
    expect(shown.at(-1)).toMatchObject({ messageId: reply.messageId, metadata: { saved: true } });
    expect(new Set(shown.map(({ messageId }) => messageId)).size).toBe(4);
  });
});

describe("shouldReconnectAfterStreamError", () => {
  const badStatus = (status: number) =>
    new RunStreamError({ reason: new RunStreamBadStatus({ status, body: "" }) });

  it("reconnects after transient statuses and read failures", () => {
    const offline = new RunStreamReadFailed({ cause: new TypeError("Network request failed") });
    expect(shouldReconnectAfterStreamError(badStatus(503))).toBe(true);
    expect(shouldReconnectAfterStreamError(new RunStreamError({ reason: offline }))).toBe(true);
  });
});
