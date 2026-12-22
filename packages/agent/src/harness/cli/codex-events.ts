import { count, list, modelUsage, record, text, type CliEvent, type CliToolCall, type CliTranscript, type ReadCliEvent, type TokenTotals } from "./transcript";

const SHELL_WRAPPER = /^(?:\/[\w./-]*\/)?(?:ba|z)?sh -l?c (?:'([\s\S]*)'|"([\s\S]*)"|([\s\S]*))$/;

function shellCommand(command: string) {
  const [, single, double, bare] = SHELL_WRAPPER.exec(command) ?? [];
  if (single !== undefined) return single.replaceAll(`'\\''`, "'").replaceAll(`'"'"'`, "'");
  if (double !== undefined) return double.replace(/\\(["\\$`])/g, "$1");
  return bare ?? command;
}

function fileCall(change: CliEvent, transcript: CliTranscript): CliToolCall {
  const path = transcript.path(change.path);
  if (change.kind === "add") return { toolName: "write", input: { path } };
  if (change.kind === "delete") return { toolName: "delete", input: { path }, dynamic: true };
  return { toolName: "edit", input: { path, edits: [] } };
}

function calls(item: CliEvent, transcript: CliTranscript): readonly CliToolCall[] {
  switch (item.type) {
    case "command_execution":
      return [{ toolName: "bash", input: { command: shellCommand(text(item.command)) } }];
    case "file_change":
      return list(item.changes).map((change) => fileCall(record(change), transcript));
    case "mcp_tool_call":
      return [{ toolName: `${text(item.server)}.${text(item.tool)}`, input: item.arguments ?? {}, dynamic: true }];
    case "web_search":
      return [{ toolName: "web_search", input: { query: text(item.query) }, dynamic: true }];
    case "tool_call":
    case "collab_tool_call":
      return [{ toolName: text(item.tool) || "tool", input: item.prompt ? { prompt: text(item.prompt) } : {}, dynamic: true }];
    default:
      return [];
  }
}

function outcome(item: CliEvent) {
  const failed = item.status === "failed" || item.status === "declined";
  if (item.type === "command_execution") {
    const { exit_code: exitCode } = item;
    const ok = !failed && (exitCode === undefined || exitCode === null || exitCode === 0);
    const ending = !ok && typeof exitCode === "number" ? `\n\nThe command exited with code ${exitCode}.` : "";
    return { ok, output: `${text(item.aggregated_output).trimEnd()}${ending}`.trimStart() };
  }
  if (item.type === "mcp_tool_call") {
    const error = text(record(item.error).message);
    const content = list(record(item.result).content).map((block) => text(record(block).text)).filter(Boolean).join("\n");
    return { ok: !failed && !error, output: error || content };
  }
  return { ok: !failed, output: "" };
}

const used = (now: TokenTotals, before: TokenTotals | undefined): TokenTotals => {
  if (!before || now.input < before.input || now.output < before.output) return now;
  return {
    input: now.input - before.input,
    cached: Math.max(0, now.cached - before.cached),
    cacheWrites: Math.max(0, now.cacheWrites - before.cacheWrites),
    output: now.output - before.output,
  };
};

export function codexEvents(options: { readonly callPrefix: string; readonly baseline?: TokenTotals | undefined }): ReadCliEvent {
  let lastError = "";
  return (event, transcript) => {
    switch (event.type) {
      case "thread.started":
        transcript.sessionId = text(event.thread_id) || undefined;
        return;
      case "item.started":
      case "item.completed": {
        const item = record(event.item);
        const done = event.type === "item.completed";
        if (item.type === "agent_message" || item.type === "reasoning") {
          if (!done) return;
          transcript.startStepAfterAnswers();
          transcript.say(item.type === "reasoning" ? "reasoning" : "text", text(item.text));
          return;
        }
        calls(item, transcript).forEach((call, index) => {
          const id = `${options.callPrefix}_${text(item.id)}_${index}`;
          if (transcript.callName(id) === undefined) {
            transcript.startStepAfterAnswers();
            transcript.call(id, call);
          }
          if (!done) return;
          const { ok, output } = outcome(item);
          transcript.answer(id, ok, output);
        });
        return;
      }
      case "turn.completed": {
        const usage = record(event.usage);
        const totals = {
          input: count(usage.input_tokens),
          cached: count(usage.cached_input_tokens),
          cacheWrites: count(usage.cache_write_input_tokens),
          output: count(usage.output_tokens),
        };
        transcript.totals = totals;
        transcript.failure = undefined;
        transcript.meter(modelUsage(used(totals, options.baseline)));
        return;
      }
      case "turn.failed":
        transcript.failure = text(record(event.error).message) || lastError || "Codex could not finish the turn.";
        return;
      case "error":
        lastError = text(event.message);
        transcript.failure = lastError || undefined;
    }
  };
}
