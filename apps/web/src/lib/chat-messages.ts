import { hasFinalToolState } from "@multibox/shared/assistant-parts";
import type { Doc } from "@multibox/backend/convex/_generated/dataModel";
import { isToolUIPart } from "@multibox/shared/ui-message-parts";
import type { UIMessage } from "ai";

export type StoredMessageRow = Pick<
  Doc<"messages">,
  "messageId" | "role" | "partsPieces" | "partsOpenPiece" | "metadata" | "updatedAt"
> & { parts: UIMessage["parts"] };

export function toUIMessage(row: StoredMessageRow): UIMessage {
  return {
    id: row.messageId,
    role: row.role,
    parts: row.parts,
    metadata: row.metadata,
  };
}

function isCompleteToolPart(part: UIMessage["parts"][number]) {
  return isToolUIPart(part) && hasFinalToolState(part);
}

function normalizeStoppedAssistantPart(part: UIMessage["parts"][number]): UIMessage["parts"][number] | null {
  if (isToolUIPart(part)) {
    return isCompleteToolPart(part) ? part : null;
  }

  if ((part.type === "text" || part.type === "reasoning") && "state" in part && part.state === "streaming") {
    return {
      ...part,
      state: "done",
    };
  }

  return part;
}

function trimDanglingStepStarts(parts: UIMessage["parts"]) {
  const trimmed = [...parts];

  while (trimmed.at(-1)?.type === "step-start") {
    trimmed.pop();
  }

  return trimmed;
}

export function sanitizeStoppedAssistantParts(parts: UIMessage["parts"]): UIMessage["parts"] {
  return trimDanglingStepStarts(parts.flatMap((part) => {
    const normalizedPart = normalizeStoppedAssistantPart(part);
    return normalizedPart ? [normalizedPart] : [];
  }));
}
