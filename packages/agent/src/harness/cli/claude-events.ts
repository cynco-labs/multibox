import { count, list, modelUsage, parseCliLine, record, text, type CliEvent, type CliToolCall, type CliTranscript, type ReadCliEvent } from "./transcript";

const NUMBERED_LINE = /^\s*\d+(?:\t|→)/;

function withoutLineNumbers(output: string) {
  const lines = output.split("\n");
  return lines.every((line) => line === "" || NUMBERED_LINE.test(line))
    ? lines.map((line) => line.replace(NUMBERED_LINE, "")).join("\n")
    : output;
}

function toolCall(name: string, input: CliEvent, transcript: CliTranscript): CliToolCall {
  const path = transcript.path(input.file_path ?? input.target_file ?? input.path);
  switch (name) {
    case "Bash":
    case "run_terminal_command":
      return { toolName: "bash", input: { command: text(input.command) } };
    case "Read":
    case "read_file":
      return { toolName: "read", input: { path } };
    case "Write":
      return { toolName: "write", input: { path, content: text(input.content) } };
    case "Edit":
    case "search_replace":
      return { toolName: "edit", input: { path, edits: [{ oldText: text(input.old_string), newText: text(input.new_string) }] } };
    default:
      return { toolName: name || "tool", input, dynamic: true };
  }
}

function resultText(content: unknown) {
  if (typeof content === "string") return content;
  return list(content).map((block) => {
    const { type, text: value } = record(block);
    return type === "text" ? text(value) : `[${text(type) || "content"}]`;
  }).join("\n");
}

function grokResult(content: string) {
  if (!content.startsWith("{")) return undefined;
  const result = parseCliLine(content);
  if (result.type === "Bash") {
    return { ok: result.exit_code === 0, output: text(result.output_for_prompt).replace(/^exit: -?\d+\n/, "") };
  }
  if (result.type === "ReadFile") {
    const file = record(result.FileContent);
    return typeof file.raw_output === "string" ? { ok: true, output: file.raw_output } : undefined;
  }
  if (result.type === "SearchReplace") {
    const edited = record(result.EditsApplied);
    return typeof edited.tool_output_for_prompt === "string"
      ? { ok: true, output: edited.tool_output_for_prompt }
      : { ok: false, output: content };
  }
  return undefined;
}

export function claudeEvents(): ReadCliEvent {
  const blocks = new Map<unknown, string>();
  const streamed = new Set<string>();
  let usage: CliEvent = {};
  let messageId = "";

  const readStream = (event: CliEvent, transcript: CliTranscript) => {
    switch (event.type) {
      case "message_start": {
        const message = record(event.message);
        messageId = text(message.id);
        streamed.add(messageId);
        usage = record(message.usage);
        blocks.clear();
        transcript.startStep();
        return;
      }
      case "content_block_start": {
        const block = record(event.content_block);
        if (block.type === "text" || block.type === "thinking") {
          blocks.set(event.index, transcript.startText(block.type === "text" ? "text" : "reasoning"));
        } else if (block.type === "tool_use") {
          transcript.announceCall(text(block.id), toolCall(text(block.name), {}, transcript));
        }
        return;
      }
      case "content_block_delta": {
        const delta = record(event.delta);
        const id = blocks.get(event.index);
        if (id) transcript.writeText(id, text(delta.type === "thinking_delta" ? delta.thinking : delta.text));
        return;
      }
      case "content_block_stop": {
        const id = blocks.get(event.index);
        if (id) transcript.endText(id);
        return;
      }
      case "message_delta":
        usage = { ...usage, ...record(event.usage) };
        return;
      case "message_stop": {
        const cached = count(usage.cache_read_input_tokens);
        const cacheWrites = count(usage.cache_creation_input_tokens);
        transcript.meter(modelUsage({
          input: count(usage.input_tokens) + cached + cacheWrites,
          cached,
          cacheWrites,
          output: count(usage.output_tokens),
        }, usage));
      }
    }
  };

  const readAssistant = (message: CliEvent, transcript: CliTranscript) => {
    if (message.model === "<synthetic>") return;
    const alreadyStreamed = streamed.has(text(message.id));
    for (const block of list(message.content).map(record)) {
      if (block.type === "tool_use") transcript.call(text(block.id), toolCall(text(block.name), record(block.input), transcript));
      else if (alreadyStreamed) continue;
      else if (block.type === "text") transcript.say("text", text(block.text));
      else if (block.type === "thinking") transcript.say("reasoning", text(block.thinking));
    }
  };

  const readResults = (content: unknown, transcript: CliTranscript) => {
    for (const block of list(content).map(record)) {
      if (block.type !== "tool_result") continue;
      const id = text(block.tool_use_id);
      const output = resultText(block.content);
      const known = grokResult(output);
      const shown = known?.output ?? output;
      transcript.answer(id, known?.ok ?? block.is_error !== true, transcript.callName(id) === "read" ? withoutLineNumbers(shown) : shown);
    }
  };

  return (event, transcript) => {
    if (typeof event.parent_tool_use_id === "string") return;
    if (event.type === "system" && event.subtype === "init") transcript.sessionId = text(event.session_id) || undefined;
    else if (event.type === "stream_event") readStream(record(event.event), transcript);
    else if (event.type === "assistant") readAssistant(record(event.message), transcript);
    else if (event.type === "user") readResults(record(event.message).content, transcript);
    else if (event.type === "result") {
      const cost = count(event.total_cost_usd);
      if (cost > 0) transcript.cost = cost;
      transcript.failure = event.is_error === true
        ? text(event.result) || list(event.errors).map(text).filter(Boolean).join("\n") || `The agent stopped: ${text(event.subtype) || "unknown error"}.`
        : undefined;
    }
  };
}
