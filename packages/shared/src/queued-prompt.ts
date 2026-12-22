import { isVideo } from "./prompt-file-part";

export type DiffPromptContext = {
  id: string;
  file: string;
  start: number;
  end: number;
  side: "additions" | "deletions";
  endSide: "additions" | "deletions";
  content: string;
};

export function appendDiffPromptContexts(message: string, contexts: readonly DiffPromptContext[]) {
  if (contexts.length === 0) return message.trim();

  const serialized = contexts
    .map((context) => {
      const lines = context.start === context.end
        ? `${context.start}`
        : `${context.start}-${context.end}`;
      return [
        `<code_context path=${JSON.stringify(context.file)} lines="${lines}" side="${context.side}">`,
        context.content,
        "</code_context>",
      ].join("\n");
    })
    .join("\n\n");

  return message.trim() ? `${message.trim()}\n\n${serialized}` : serialized;
}

export function queuedPromptPreview(prompt: {
  text: string;
  files: ReadonlyArray<{ mediaType: string }>;
  contexts: readonly DiffPromptContext[];
}) {
  const firstLine = prompt.text.trim().split("\n")[0];
  if (firstLine) return firstLine;
  if (prompt.contexts.length > 0) return "Code context";
  return prompt.files.some((file) => isVideo(file.mediaType)) ? "Video attachment" : "Image attachment";
}
