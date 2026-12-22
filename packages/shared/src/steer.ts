import type { FileUIPart, UIMessage } from "ai";
import { Predicate } from "effect";

type Part = UIMessage["parts"][number];

export const STEER_PART = "data-steer";

export type SteerData = {
  readonly id: string;
  readonly text: string;
  readonly files: readonly FileUIPart[];
  readonly prompt?: string;
};

export type SteerPart = { readonly type: typeof STEER_PART; readonly data: SteerData };

export const isSteerPart = (part: { readonly type: string }): part is SteerPart =>
  part.type === STEER_PART
  && "data" in part
  && Predicate.isObject(part.data)
  && "id" in part.data && Predicate.isString(part.data.id)
  && "text" in part.data && Predicate.isString(part.data.text)
  && "files" in part.data && Array.isArray(part.data.files);

export const steerPrompt = ({ prompt, text }: SteerData) => prompt ?? text;

export type SteerSegment = { readonly id: string; readonly role: "user" | "assistant"; readonly parts: UIMessage["parts"] };

const hasContent = (parts: readonly Part[]) => parts.some((part) => part.type !== "step-start");

export function splitAtSteers(messageId: string, parts: UIMessage["parts"]): SteerSegment[] {
  const segments: SteerSegment[] = [];
  let reply: Part[] = [];
  for (const part of parts) {
    if (!isSteerPart(part)) {
      reply.push(part);
      continue;
    }
    const { id, text, files } = part.data;
    if (hasContent(reply)) segments.push({ id: `${messageId}:before-${id}`, role: "assistant", parts: reply });
    segments.push({ id, role: "user", parts: [...files, ...(text ? [{ type: "text" as const, text }] : [])] });
    reply = [];
  }
  return [...segments, { id: messageId, role: "assistant", parts: reply }];
}
