import { mergePersistedAssistantParts } from "@kael/shared/assistant-parts";
import { isRetryableStatus } from "@kael/shared/retryable-status";
import type { RunStreamError } from "@kael/shared/run-stream";
import { isSteerPart, splitAtSteers } from "@kael/shared/steer";
import type { UIMessage } from "ai";

export type ThreadDisplayMessage = {
  messageId: string;
  role: string;
  parts: UIMessage["parts"];
  metadata?: unknown;
  createdAt?: number;
  updatedAt?: number;
};

type ReconcileThreadMessagesOptions = {
  persistedMessages: ThreadDisplayMessage[];
  optimisticUserMessage: ThreadDisplayMessage | null;
  streamingAssistantMessage: ThreadDisplayMessage | null;
  allowPersistedPartRemoval: boolean;
};

export function reconcileThreadMessages({
  persistedMessages,
  optimisticUserMessage,
  streamingAssistantMessage,
  allowPersistedPartRemoval,
}: ReconcileThreadMessagesOptions) {
  const next = [...persistedMessages];

  if (
    optimisticUserMessage
    && !next.some((message) => message.messageId === optimisticUserMessage.messageId)
  ) {
    next.push(optimisticUserMessage);
  }

  if (!streamingAssistantMessage) return next;

  const persistedIndex = next.findIndex(
    (message) => message.messageId === streamingAssistantMessage.messageId,
  );
  if (persistedIndex < 0) {
    next.push(streamingAssistantMessage);
    return next;
  }

  const persistedMessage = next[persistedIndex];
  if (!persistedMessage) return next;

  next[persistedIndex] = {
    ...streamingAssistantMessage,
    ...persistedMessage,
    parts: mergePersistedAssistantParts(
      streamingAssistantMessage.parts,
      persistedMessage.parts,
      { allowPersistedRemoval: allowPersistedPartRemoval },
    ),
    metadata: persistedMessage.metadata ?? streamingAssistantMessage.metadata,
  };

  return next;
}

export function withSteersInPlace(messages: ThreadDisplayMessage[]): ThreadDisplayMessage[] {
  return messages.flatMap((message): ThreadDisplayMessage[] => message.role === "assistant" && message.parts.some(isSteerPart)
    ? splitAtSteers(message.messageId, message.parts).map(({ id, role, parts }) =>
        id === message.messageId ? { ...message, parts } : { messageId: id, role, parts })
    : [message]);
}

export function shouldReconnectAfterStreamError(error: RunStreamError) {
  return error.reason._tag !== "RunStreamBadStatus" || isRetryableStatus(error.reason.status);
}
