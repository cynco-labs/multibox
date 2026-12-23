import { describe, expect, it } from "vite-plus/test";

import { parseSkillFrontmatter } from "./skills";

describe("parseSkillFrontmatter", () => {
  it("reads quoted, folded, and literal values and ignores other keys", () => {
    expect(parseSkillFrontmatter("---\nname: \"gh-stack\"\nlicense: MIT\ndescription: 'It''s stacked'\n---\n")).toEqual({
      name: "gh-stack",
      description: "It's stacked",
    });
    expect(parseSkillFrontmatter("---\nname: notes\ndescription: >-\n  Use when asked\n  to take notes.\nmetadata:\n  owner: me\n---\n").description)
      .toBe("Use when asked to take notes.");
    expect(parseSkillFrontmatter("---\ndescription: |\n  line one\n  line two\n---").description).toBe("line one\nline two");
    expect(parseSkillFrontmatter("---\ndescription: plain\n  continued # comment\n---").description).toBe("plain continued");
  });
});
