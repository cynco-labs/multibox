import { count, modelUsage, record, text, type CliEvent, type CliToolCall, type CliTranscript, type ReadCliEvent } from "./transcript";

const FILE_CONTENT = /<content>\n([\s\S]*?)(?:\n\n\((?:Output capped|Showing lines|End of file)[^\n]*)?\n<\/content>/;

function toolCall(tool: string, input: CliEvent, transcript: CliTranscript): CliToolCall {
  const path = transcript.path(input.filePath);
  switch (tool) {
    case "bash":
      return { toolName: "bash", input: { command: text(input.command) } };
    case "read":
      return { toolName: "read", input: { path } };
    case "write":
      return { toolName: "write", input: { path, content: text(input.content) } };
    case "edit":
      return { toolName: "edit", input: { path, edits: [{ oldText: text(input.oldString), newText: text(input.newString) }] } };
    default:
      return { toolName: tool === "apply_patch" ? "patch" : tool || "tool", input, dynamic: true };
  }
}

function readContent(output: string) {
  const content = FILE_CONTENT.exec(output)?.[1];
  return content === undefined ? output : content.split("\n").map((line) => line.replace(/^\d+: /, "")).join("\n");
}

function readTool(part: CliEvent, transcript: CliTranscript) {
  const id = text(part.callID);
  const tool = text(part.tool);
  const state = record(part.state);
  transcript.call(id, toolCall(tool, record(state.input), transcript));
  if (state.status === "error") {
    transcript.answer(id, false, text(state.error));
    return;
  }
  const { exit } = record(state.metadata);
  const output = text(state.output);
  transcript.answer(id, tool !== "bash" || typeof exit !== "number" || exit === 0, tool === "read" ? readContent(output) : output);
}

function errorMessage(error: unknown) {
  const { name, data } = record(error);
  return text(record(data).message) || text(name) || "OpenCode could not finish the turn.";
}

export function opencodeEvents(): ReadCliEvent {
  return (event, transcript) => {
    transcript.sessionId ??= text(event.sessionID) || undefined;
    const part = record(event.part);
    switch (event.type) {
      case "step_start":
        transcript.startStep();
        return;
      case "text":
      case "reasoning":
        transcript.say(event.type, text(part.text));
        return;
      case "tool_use":
        readTool(part, transcript);
        return;
      case "step_finish": {
        const tokens = record(part.tokens);
        const cache = record(tokens.cache);
        const cached = count(cache.read);
        const cacheWrites = count(cache.write);
        transcript.meter(modelUsage({
          input: count(tokens.input) + cached + cacheWrites,
          cached,
          cacheWrites,
          output: count(tokens.output) + count(tokens.reasoning),
        }));
        return;
      }
      case "error":
        transcript.failure = errorMessage(event.error);
    }
  };
}
