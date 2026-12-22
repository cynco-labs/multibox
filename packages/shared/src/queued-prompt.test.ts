import { describe, expect, it } from "vite-plus/test";

import { appendDiffPromptContexts, type DiffPromptContext, queuedPromptPreview } from "./queued-prompt";

const context: DiffPromptContext = {
  id: "entry:additions:4:additions:5", file: "src/parse.ts", start: 4, end: 5, side: "additions", endSide: "additions", content: "const a = 1;",
};

describe("queued prompts", () => {
  it("writes selected code after the message", () => {
    expect(appendDiffPromptContexts(" Why? ", [])).toBe("Why?");
    expect(appendDiffPromptContexts("Why?", [context])).toBe(
      'Why?\n\n<code_context path="src/parse.ts" lines="4-5" side="additions">\nconst a = 1;\n</code_context>',
    );
  });

  it("previews the first line, or says what is attached", () => {
    expect(queuedPromptPreview({ text: "\nFix it\nthen test", files: [], contexts: [] })).toBe("Fix it");
    expect(queuedPromptPreview({ text: "", files: [], contexts: [context] })).toBe("Code context");
    expect(queuedPromptPreview({ text: "", files: [{ mediaType: "video/mp4" }], contexts: [] })).toBe("Video attachment");
    expect(queuedPromptPreview({ text: "", files: [{ mediaType: "image/png" }], contexts: [] })).toBe("Image attachment");
  });
});
