import type { ReasoningEffort } from "@kael/backend/convex/lib/projectSettings";
import type { AgentHarness } from "@kael/shared/agent-harnesses";
import { Predicate } from "effect";
import type { FileUIPart } from "ai";
import type { AgentProvider } from "@kael/backend/convex/lib/projectSettings";

type ThreadStartNavigationOptions = {
  projectId: string;
  threadId: string;
  prompt?: string;
  files?: FileUIPart[];
  provider?: AgentProvider;
  model?: string;
  reasoningEffort?: ReasoningEffort;
  harness?: AgentHarness;
};

export function handOffThreadStart({
  projectId,
  threadId,
  prompt,
  files = [],
  provider,
  model,
  reasoningEffort,
  harness,
}: ThreadStartNavigationOptions) {
  if (prompt?.trim() || files.length > 0) writeThreadPromptHandoff(threadId, { text: prompt ?? "", files });
  const route = {
    to: "/project/$projectId/thread/$threadId" as const,
    params: { projectId, threadId },
  };

  return {
    ...route,
    search: {
      ...(prompt ? { prompt } : {}),
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...(harness ? { harness } : {}),
    },
    mask: {
      ...route,
      search: {},
    },
  };
}

export type ThreadPromptHandoff = {
  text: string;
  files: FileUIPart[];
};

const threadPromptHandoffKey = (threadId: string) => `thread-prompt-handoff:${threadId}`;

export function writeThreadPromptHandoff(threadId: string, handoff: ThreadPromptHandoff) {
  window.sessionStorage.setItem(threadPromptHandoffKey(threadId), JSON.stringify(handoff));
}

const isHandoffFilePart = (value: unknown): value is FileUIPart =>
  Predicate.isObject(value)
  && value.type === "file"
  && Predicate.isString(value.url)
  && Predicate.isString(value.mediaType)
  && (value.filename === undefined || Predicate.isString(value.filename));

export function readThreadPromptHandoff(threadId: string): ThreadPromptHandoff | null {
  if (typeof window === "undefined") {
    return null;
  }

  const raw = window.sessionStorage.getItem(threadPromptHandoffKey(threadId));
  if (!raw) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Predicate.isObject(parsed)) {
    return null;
  }

  const text = typeof parsed.text === "string" ? parsed.text : "";
  const files = Array.isArray(parsed.files) ? parsed.files.filter(isHandoffFilePart) : [];

  return text.trim() || files.length > 0 ? { text, files } : null;
}

export function consumeThreadPromptHandoff(threadId: string): boolean {
  const key = threadPromptHandoffKey(threadId);
  const submittedKey = `${key}:submitted`;
  if (window.sessionStorage.getItem(submittedKey) === "submitted") {
    return false;
  }

  window.sessionStorage.setItem(submittedKey, "submitted");
  window.sessionStorage.removeItem(key);
  return true;
}

export function releaseThreadPromptHandoff(threadId: string, handoff: ThreadPromptHandoff) {
  window.sessionStorage.removeItem(`${threadPromptHandoffKey(threadId)}:submitted`);
  writeThreadPromptHandoff(threadId, handoff);
}
