import { defaultUrlTransform } from "streamdown";
import { describe, expect, it } from "vite-plus/test";

import { markdownUrlTransform } from "./markdown-url";

type Node = Parameters<typeof markdownUrlTransform>[2];
const img: Node = { type: "element", tagName: "img", properties: {}, children: [] };
const link: Node = { type: "element", tagName: "a", properties: {}, children: [] };

describe("markdownUrlTransform", () => {
  it("loads images from this site, GitHub and inline data, which reveal nothing to anyone new", () => {
    for (const src of [
      "/api/images/a.png",
      "https://github.com/user-attachments/assets/1",
      "https://private-user-images.githubusercontent.com/1/2.png",
      "data:image/png;base64,AAAA",
    ]) {
      expect(markdownUrlTransform(src, "src", img)).toBe(src);
    }
  });

  it("drops images from any other host, so agent output cannot send data out in an image URL", () => {
    for (const src of ["https://attacker.example/pixel.png?secret=1", "http://github.com/a.png", "https://github.com.attacker.example/a.png", "//attacker.example/a.png", "a.png"]) {
      expect(markdownUrlTransform(src, "src", img)).toBeNull();
    }
  });

  it("leaves links to Streamdown's own rules", () => {
    for (const href of ["https://attacker.example/", "javascript:alert(1)", "/a"]) {
      expect(markdownUrlTransform(href, "href", link)).toBe(defaultUrlTransform(href, "href", link));
    }
  });
});
