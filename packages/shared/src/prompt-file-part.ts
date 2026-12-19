import type { FileUIPart, UIMessage } from "ai";
import { Predicate } from "effect";

type MessagePart = UIMessage["parts"][number];

export type PromptFilePart = {
  readonly type: "file";
  readonly filename: string;
  readonly mediaType: string;
  readonly url: string;
  readonly providerMetadata: { readonly multibox: { readonly r2Key: string } };
};

export function promptFilePart(file: { filename: string; mediaType: string; url: string; r2Key: string }): PromptFilePart {
  return {
    type: "file",
    filename: file.filename,
    mediaType: file.mediaType,
    url: file.url,
    providerMetadata: { multibox: { r2Key: file.r2Key } },
  };
}

export function r2KeyOf(part: MessagePart): string | null {
  if (part.type !== "file" || !Predicate.isObject(part.providerMetadata)) return null;
  const multibox = part.providerMetadata.multibox;
  return Predicate.isObject(multibox) && Predicate.isString(multibox.r2Key) ? multibox.r2Key : null;
}

export function withR2Key(part: FileUIPart, r2Key: string, size: number): FileUIPart {
  const multibox = Predicate.isObject(part.providerMetadata?.multibox) ? part.providerMetadata.multibox : {};
  return {
    ...part,
    providerMetadata: { ...part.providerMetadata, multibox: { ...multibox, r2Key, size } },
  };
}

export function fileSizeOf(part: FileUIPart): number | null {
  const multibox = part.providerMetadata?.multibox;
  return Predicate.isObject(multibox) && Predicate.isNumber(multibox.size) ? multibox.size : null;
}

export const PROMPT_ATTACHMENT_ACCEPT = "image/*,video/*";
export const MAX_ATTACHMENT_BYTES = 50 * 1_024 * 1_024;

export const isVideo = (mediaType: string) => mediaType.startsWith("video/");
export const isPromptAttachment = (mediaType: string) => mediaType.startsWith("image/") || isVideo(mediaType);

export function attachmentTooLarge(file: { readonly type: string; readonly size: number }) {
  if (file.size <= MAX_ATTACHMENT_BYTES) return null;
  return isVideo(file.type) ? "Videos can be at most 50 MB." : "Images can be at most 50 MB.";
}

export function stripMultiboxMetadata(part: MessagePart): MessagePart {
  if (part.type !== "file" || !Predicate.isObject(part.providerMetadata)) return part;

  const providerMetadata = { ...part.providerMetadata };
  delete providerMetadata.multibox;
  return {
    ...part,
    providerMetadata: Object.keys(providerMetadata).length > 0 ? providerMetadata : undefined,
  };
}
