import { readFileSync } from "node:fs";

import type { UIMessageChunk } from "ai";
import { describe, expect, it } from "vite-plus/test";

import { addModelUsage, emptyUsage } from "../model";
import { TurnRecorder } from "../record";
import { claudeEvents } from "./claude-events";
import { codexEvents } from "./codex-events";
import { opencodeEvents } from "./opencode-events";
import { CliTranscript, parseCliLine, type ReadCliEvent } from "./transcript";

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}.jsonl`, import.meta.url), "utf8").trim().split("\n");

function replay(readEvent: ReadCliEvent, lines: readonly (string | object)[]) {
  const transcript = new CliTranscript("/work");
  const recorder = new TurnRecorder();
  const chunks: UIMessageChunk[] = [];
  let usage = emptyUsage;
  const take = () => {
    const taken = transcript.take();
    chunks.push(...taken.chunks);
    for (const chunk of taken.chunks) recorder.apply(chunk);
    for (const spent of taken.usages) usage = addModelUsage(usage, spent);
  };
  for (const line of lines) {
    readEvent(parseCliLine(typeof line === "string" ? line : JSON.stringify(line)), transcript);
    take();
  }
  transcript.finish();
  take();
  return { transcript, chunks, usage, parts: recorder.parts };
}

const command = "echo hi > a.txt && cat a.txt";
const sharedParts = (ids: string) => [
  { type: "step-start" },
  { type: "reasoning", text: "Let me think", state: "done" },
  { type: "text", text: "Step 0", state: "done" },
  { type: "tool-bash", toolCallId: `${ids}_0`, state: "output-available", input: { command }, output: { ok: true } },
  { type: "step-start" },
  { type: "text", text: "Step 1", state: "done" },
  { type: "tool-read", toolCallId: `${ids}_1`, state: "output-available", input: { path: "a.txt" }, output: { ok: true, text: "hi" } },
  { type: "step-start" },
  { type: "text", text: "Step 2", state: "done" },
  { type: "tool-edit", toolCallId: `${ids}_2`, state: "output-available", input: { path: "a.txt", edits: [{ oldText: "hi", newText: "hello" }] }, output: { ok: true } },
  { type: "step-start" },
  { type: "text", text: "Step 3", state: "done" },
  { type: "tool-bash", toolCallId: `${ids}_3`, state: "output-available", input: { command: "exit 3" }, output: { ok: false } },
  { type: "step-start" },
  { type: "text", text: "All done.", state: "done" },
];

describe("Claude Code events", () => {
  it("records a captured turn as Kael's own parts", () => {
    const { transcript, usage, parts, chunks } = replay(claudeEvents(), fixture("claude"));
    expect(parts).toMatchObject(sharedParts("toolu"));
    expect(parts).toHaveLength(15);
    expect(usage).toMatchObject({ inputTokens: 725, outputTokens: 100, cachedInputTokens: 200, cacheWriteTokens: 25 });
    expect(transcript.cost).toBe(0.0020825);
    expect(transcript.failure).toBeUndefined();
    expect(transcript.sessionId).toBe("5b2a4d3e-1111-4222-8333-444455556666");
    expect(chunks.filter((chunk) => chunk.type === "start-step")).toHaveLength(5);
    expect(chunks.filter((chunk) => chunk.type === "finish-step")).toHaveLength(5);
  });

  it("leaves out what a subagent says and reports a refused key as the failure", () => {
    const { transcript, parts } = replay(claudeEvents(), [
      { type: "assistant", parent_tool_use_id: "toolu_9", message: { id: "m", content: [{ type: "text", text: "inner" }] } },
      { type: "assistant", parent_tool_use_id: null, message: { id: "s", model: "<synthetic>", content: [{ type: "text", text: "API Error: 401" }] } },
      { type: "result", subtype: "success", is_error: true, result: "API Error: 401" },
    ]);
    expect(parts).toEqual([]);
    expect(transcript.failure).toBe("API Error: 401");
  });

  it("shows tools Kael does not have under their own names", () => {
    const { parts } = replay(claudeEvents(), [
      { type: "assistant", parent_tool_use_id: null, message: { id: "m", content: [{ type: "tool_use", id: "t1", name: "WebSearch", input: { query: "effect" } }, { type: "tool_use", id: "t2", name: "Glob", input: { pattern: "*" } }] } },
      { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "found" }, { type: "image" }] }] } },
    ]);
    expect(parts).toMatchObject([
      { type: "step-start" },
      { type: "dynamic-tool", toolName: "WebSearch", state: "output-available", input: { query: "effect" }, output: "found\n[image]" },
      { type: "dynamic-tool", toolName: "Glob", state: "output-error" },
    ]);
  });
});

describe("Grok events", () => {
  it("records a captured turn as Kael's own parts", () => {
    const { usage, parts, transcript } = replay(claudeEvents(), fixture("grok"));
    expect(parts).toMatchObject(sharedParts("call"));
    expect(parts[3]).toMatchObject({ output: { ok: true, text: "hi" } });
    expect(usage).toMatchObject({ inputTokens: 500, outputTokens: 100, cachedInputTokens: 200 });
    expect(transcript.cost).toBeUndefined();
  });
});

describe("Amp events", () => {
  const assistant = (id: string, content: object[], usage?: object) => ({
    type: "assistant", session_id: "T-1", parent_tool_use_id: null, message: { id, role: "assistant", content, ...(usage ? { usage } : {}) },
  });
  const result = (id: string, content: string, isError = false) => ({
    type: "user", session_id: "T-1", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] },
  });

  it("records whole messages, its own tools and each message's tokens once", () => {
    const spent = { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 2, output_tokens: 7 };
    const { parts, usage, transcript } = replay(claudeEvents(), [
      { type: "system", subtype: "init", session_id: "T-1", cwd: "/work", tools: [], mcp_servers: [] },
      assistant("m1", [{ type: "thinking", thinking: "Hm" }, { type: "tool_use", id: "t1", name: "shell_command", input: { command: "exit 2" } }], spent),
      assistant("m1", [{ type: "tool_use", id: "t2", name: "create_file", input: { path: "/work/a.txt", content: "hi" } }], spent),
      result("t1", JSON.stringify({ output: "boom", exitCode: 2 })),
      result("t2", "Created"),
      assistant("m2", [{ type: "tool_use", id: "t3", name: "edit_file", input: { path: "/work/a.txt", old_str: "hi", new_str: "hello" } }], spent),
      result("t3", "No match", true),
      assistant("m3", [{ type: "text", text: "All done." }], spent),
      { type: "result", subtype: "success", is_error: false, result: "All done.", session_id: "T-1" },
    ]);
    expect(parts).toMatchObject([
      { type: "step-start" },
      { type: "reasoning", text: "Hm" },
      { type: "tool-bash", input: { command: "exit 2" }, output: { ok: false, text: "boom" } },
      { type: "tool-write", input: { path: "a.txt", content: "hi" }, output: { ok: true } },
      { type: "step-start" },
      { type: "tool-edit", input: { path: "a.txt", edits: [{ oldText: "hi", newText: "hello" }] }, output: { ok: false } },
      { type: "step-start" },
      { type: "text", text: "All done." },
    ]);
    expect(usage).toMatchObject({ inputTokens: 51, cachedInputTokens: 15, cacheWriteTokens: 6, outputTokens: 21 });
    expect(transcript.sessionId).toBe("T-1");
  });

  it("reports the error Amp ends with", () => {
    const { transcript } = replay(claudeEvents(), [{ type: "result", subtype: "error_during_execution", is_error: true, error: "Out of credits" }]);
    expect(transcript.failure).toBe("Out of credits");
  });
});

const codexTurn = [
  { type: "thread.started", thread_id: "thread-1" },
  { type: "turn.started" },
  { type: "item.completed", item: { id: "item_0", type: "reasoning", text: "Looking" } },
  { type: "item.started", item: { id: "item_1", type: "command_execution", command: "/bin/bash -lc 'git status'", aggregated_output: "", status: "in_progress" } },
  { type: "item.completed", item: { id: "item_1", type: "command_execution", command: "/bin/bash -lc 'git status'", aggregated_output: "clean\n", exit_code: 0, status: "completed" } },
  { type: "item.completed", item: { id: "item_2", type: "command_execution", command: "bash -lc \"false\"", aggregated_output: "", exit_code: 1, status: "failed" } },
  { type: "item.completed", item: { id: "item_3", type: "file_change", status: "completed", changes: [{ path: "/work/src/a.ts", kind: "update" }, { path: "/work/b.ts", kind: "add" }, { path: "/work/c.ts", kind: "delete" }] } },
  { type: "item.completed", item: { id: "item_4", type: "agent_message", text: "All done." } },
  { type: "turn.completed", usage: { input_tokens: 300, cached_input_tokens: 100, cache_write_input_tokens: 0, output_tokens: 50, reasoning_output_tokens: 10 } },
];

describe("Codex events", () => {
  it("records commands, file changes and messages", () => {
    const { parts, usage, transcript } = replay(codexEvents({ callPrefix: "msg" }), codexTurn);
    expect(parts).toMatchObject([
      { type: "step-start" },
      { type: "reasoning", text: "Looking" },
      { type: "tool-bash", toolCallId: "msg_item_1_0", input: { command: "git status" }, output: { ok: true, text: "clean" } },
      { type: "step-start" },
      { type: "tool-bash", input: { command: "false" }, output: { ok: false, text: "The command exited with code 1." } },
      { type: "step-start" },
      { type: "tool-edit", input: { path: "src/a.ts" }, output: { ok: true } },
      { type: "step-start" },
      { type: "tool-write", input: { path: "b.ts" }, output: { ok: true } },
      { type: "step-start" },
      { type: "dynamic-tool", toolName: "delete", input: { path: "c.ts" }, state: "output-available" },
      { type: "step-start" },
      { type: "text", text: "All done." },
    ]);
    expect(usage).toMatchObject({ inputTokens: 300, cachedInputTokens: 100, outputTokens: 50 });
    expect(transcript.sessionId).toBe("thread-1");
  });

  it("counts only this turn's tokens in a resumed session", () => {
    const { usage, transcript } = replay(codexEvents({ callPrefix: "msg", baseline: { input: 250, cached: 90, cacheWrites: 0, output: 30 } }), codexTurn);
    expect(usage).toMatchObject({ inputTokens: 50, cachedInputTokens: 10, outputTokens: 20 });
    expect(transcript.totals).toEqual({ input: 300, cached: 100, cacheWrites: 0, output: 50 });
  });

  it("reports a failed turn and forgets errors it recovered from", () => {
    const failed = replay(codexEvents({ callPrefix: "msg" }), [{ type: "error", message: "stream lost" }, { type: "turn.failed", error: { message: "quota" } }]);
    expect(failed.transcript.failure).toBe("quota");
    const recovered = replay(codexEvents({ callPrefix: "msg" }), [{ type: "error", message: "Reconnecting" }, { type: "turn.completed", usage: {} }]);
    expect(recovered.transcript.failure).toBeUndefined();
  });
});

const opencodeTool = (tool: string, input: object, state: object) => ({
  type: "tool_use", sessionID: "ses_1", part: { type: "tool", callID: `call_${tool}`, tool, state: { status: "completed", input, ...state } },
});

describe("OpenCode events", () => {
  it("records a turn", () => {
    const { parts, usage, transcript } = replay(opencodeEvents(), [
      { type: "step_start", sessionID: "ses_1", part: { type: "step-start" } },
      { type: "reasoning", sessionID: "ses_1", part: { text: "Hm" } },
      opencodeTool("bash", { command: "exit 2" }, { output: "(no output)", metadata: { exit: 2 } }),
      opencodeTool("read", { filePath: "/work/a.txt" }, { output: "<path>/work/a.txt</path>\n<type>file</type>\n<content>\n1: hi\n2: there\n\n(End of file - total 2 lines)\n</content>" }),
      opencodeTool("edit", { filePath: "/work/a.txt", oldString: "hi", newString: "hello" }, { output: "Edited" }),
      opencodeTool("apply_patch", { patchText: "*** Begin Patch" }, { output: "Done" }),
      { type: "step_finish", sessionID: "ses_1", part: { tokens: { input: 60, output: 20, reasoning: 5, cache: { read: 40, write: 3 } } } },
      { type: "step_start", sessionID: "ses_1", part: {} },
      { type: "text", sessionID: "ses_1", part: { text: "All done." } },
    ]);
    expect(parts).toMatchObject([
      { type: "step-start" },
      { type: "reasoning", text: "Hm" },
      { type: "tool-bash", output: { ok: false } },
      { type: "tool-read", input: { path: "a.txt" }, output: { ok: true, text: "hi\nthere" } },
      { type: "tool-edit", input: { path: "a.txt", edits: [{ oldText: "hi", newText: "hello" }] } },
      { type: "dynamic-tool", toolName: "patch", output: "Done" },
      { type: "step-start" },
      { type: "text", text: "All done." },
    ]);
    expect(usage).toMatchObject({ inputTokens: 103, outputTokens: 25, cachedInputTokens: 40, cacheWriteTokens: 3 });
    expect(transcript.sessionId).toBe("ses_1");
  });

  it("reports an error", () => {
    const { transcript } = replay(opencodeEvents(), [{ type: "error", sessionID: "ses_1", error: { name: "UnknownError", data: { message: "Unexpected server error" } } }]);
    expect(transcript.failure).toBe("Unexpected server error");
  });
});

it("ignores lines that are not events", () => {
  for (const read of [claudeEvents(), codexEvents({ callPrefix: "m" }), opencodeEvents()]) {
    expect(replay(read, ["", "not json", "[]", "null", "{}"]).parts).toEqual([]);
  }
});
