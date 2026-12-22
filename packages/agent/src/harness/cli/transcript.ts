import type { LanguageModelUsage, UIMessageChunk } from "ai";

import { outputTail } from "../bash-tool";

export type CliEvent = Readonly<Record<string, unknown>>;
export type ReadCliEvent = (event: CliEvent, transcript: CliTranscript) => void;

export interface CliToolCall {
  readonly toolName: string;
  readonly input: unknown;
  readonly dynamic?: boolean;
}

export interface TokenTotals {
  readonly input: number;
  readonly cached: number;
  readonly cacheWrites: number;
  readonly output: number;
}

const UNFINISHED_CALL = "The agent stopped before this call finished.";

export const record = (value: unknown): CliEvent =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as CliEvent : {};
export const list = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : [];
export const text = (value: unknown) => typeof value === "string" ? value : "";
export const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;

export function parseCliLine(line: string): CliEvent {
  try {
    return record(JSON.parse(line));
  } catch {
    return {};
  }
}

export function modelUsage(tokens: TokenTotals, raw?: CliEvent): LanguageModelUsage {
  const { input, cached, cacheWrites, output } = tokens;
  return {
    inputTokens: input,
    inputTokenDetails: { noCacheTokens: Math.max(0, input - cached - cacheWrites), cacheReadTokens: cached, cacheWriteTokens: cacheWrites },
    outputTokens: output,
    outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
    totalTokens: input + output,
    ...(raw ? { raw: raw as NonNullable<LanguageModelUsage["raw"]> } : {}),
  };
}

export class CliTranscript {
  sessionId: string | undefined;
  failure: string | undefined;
  cost: number | undefined;
  totals: TokenTotals | undefined;
  private chunks: UIMessageChunk[] = [];
  private usages: LanguageModelUsage[] = [];
  private readonly openText = new Map<string, "text" | "reasoning">();
  private readonly openCalls = new Map<string, CliToolCall>();
  private stepOpen = false;
  private answered = false;
  private ids = 0;

  constructor(private readonly workDir: string) {}

  path(value: unknown) {
    const path = text(value);
    return path.startsWith(`${this.workDir}/`) ? path.slice(this.workDir.length + 1) : path;
  }

  startStep() {
    this.closeStep();
    this.chunks.push({ type: "start-step" });
    this.stepOpen = true;
    this.answered = false;
  }

  startText(type: "text" | "reasoning") {
    this.ensureStep();
    const id = `cli-${this.ids += 1}`;
    this.openText.set(id, type);
    this.chunks.push({ type: `${type}-start`, id });
    return id;
  }

  writeText(id: string, delta: string) {
    const type = this.openText.get(id);
    if (type && delta) this.chunks.push({ type: `${type}-delta`, id, delta });
  }

  endText(id: string) {
    const type = this.openText.get(id);
    if (!type) return;
    this.openText.delete(id);
    this.chunks.push({ type: `${type}-end`, id });
  }

  say(type: "text" | "reasoning", value: string) {
    if (!value.trim()) return;
    const id = this.startText(type);
    this.writeText(id, value);
    this.endText(id);
  }

  announceCall(toolCallId: string, { toolName, dynamic }: CliToolCall) {
    this.ensureStep();
    this.chunks.push({ type: "tool-input-start", toolCallId, toolName, ...(dynamic ? { dynamic } : {}) });
  }

  call(toolCallId: string, call: CliToolCall) {
    if (this.openCalls.has(toolCallId)) return;
    this.ensureStep();
    this.openCalls.set(toolCallId, call);
    const { toolName, input, dynamic } = call;
    this.chunks.push({ type: "tool-input-available", toolCallId, toolName, input, ...(dynamic ? { dynamic } : {}) });
  }

  callName(toolCallId: string) {
    return this.openCalls.get(toolCallId)?.toolName;
  }

  answer(toolCallId: string, ok: boolean, output: string) {
    const call = this.openCalls.get(toolCallId);
    if (!call) return;
    this.openCalls.delete(toolCallId);
    this.answered = true;
    const { text: tail, notice } = outputTail(output);
    const shown = notice ? `${tail}\n\n[${notice}]` : tail;
    const dynamic = call.dynamic ? { dynamic: true } : {};
    if (!call.dynamic) this.chunks.push({ type: "tool-output-available", toolCallId, output: { ok, text: shown } });
    else if (ok) this.chunks.push({ type: "tool-output-available", toolCallId, output: shown, ...dynamic });
    else this.chunks.push({ type: "tool-output-error", toolCallId, errorText: shown || "The tool failed.", ...dynamic });
  }

  meter(usage: LanguageModelUsage) {
    this.usages.push(usage);
  }

  startStepAfterAnswers() {
    if (this.answered && this.openCalls.size === 0) this.startStep();
  }

  take() {
    const taken = { chunks: this.chunks, usages: this.usages };
    this.chunks = [];
    this.usages = [];
    return taken;
  }

  finish() {
    for (const toolCallId of [...this.openCalls.keys()]) this.answer(toolCallId, false, UNFINISHED_CALL);
    this.closeStep();
  }

  private ensureStep() {
    if (!this.stepOpen) this.startStep();
  }

  private closeStep() {
    for (const id of [...this.openText.keys()]) this.endText(id);
    if (this.stepOpen) this.chunks.push({ type: "finish-step" });
    this.stepOpen = false;
  }
}
