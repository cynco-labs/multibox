import { describe, expect, it } from "vite-plus/test";

import { cutText, searchableText } from "./message-text";

describe("message text", () => {
  it("joins what was written and leaves out tool calls and files", () => {
    expect(searchableText([{ type: "text", text: "One" }, { type: "tool-bash", input: "ls" }, { type: "text", text: "Two " }])).toBe("One\n\nTwo");
  });

  it("never cuts an emoji in half", () => {
    expect(cutText("ab🙂", 3)).toBe("ab");
    expect(cutText("ab🙂", 4)).toBe("ab🙂");
  });
});
