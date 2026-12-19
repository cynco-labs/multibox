import { describe, expect, it } from "vite-plus/test";

import { readUpTo } from "./read-up-to";

const streamed = (sizes: number[], headers?: HeadersInit) => new Response(new ReadableStream<Uint8Array>({
  start(controller) {
    for (const size of sizes) controller.enqueue(new Uint8Array(size).fill(97));
    controller.close();
  },
}), { headers });

describe("readUpTo", () => {
  it("reads a body up to the limit across chunks", async () => {
    await expect(readUpTo(streamed([4, 3]), 7)).resolves.toEqual(new Uint8Array(7).fill(97));
    await expect(readUpTo(new Response(null), 7)).resolves.toEqual(new Uint8Array());
  });

  it("stops at the first chunk past the limit, or before reading when the declared length is larger", async () => {
    await expect(readUpTo(streamed([4, 4]), 7)).resolves.toBeUndefined();
    await expect(readUpTo(streamed([1], { "content-length": "8" }), 7)).resolves.toBeUndefined();
  });
});
