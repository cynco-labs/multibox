import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { sourceHash } from "../../scripts/blood-source-hash.mjs";

const built = new URL("../../apps/web/src/components/landing/", import.meta.url);

async function open() {
  const { instance } = await WebAssembly.instantiate(readFileSync(new URL("landing.wasm", built)));
  const wasm = instance.exports;
  const page = wasm.kael_open(0, 0);
  const edits = () => {
    const length = wasm.kael_editing(page) >>> 0;
    if (length === 0) return "";
    const at = wasm.blood_alloc(length, 1) >>> 0;
    wasm.kael_edited(page, at, length);
    return new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, at, length));
  };
  const press = (key) => wasm.kael_key(page, key.charCodeAt(0));
  return { wasm, page, edits, press };
}

test("the built files match the Blood sources: run `pnpm --filter @kael/landing generate` if not", () => {
  assert.equal(readFileSync(new URL("built.txt", import.meta.url), "utf8").trim(), sourceHash(import.meta.dirname));
});

test("the page is whole without its module", () => {
  const html = readFileSync(new URL("page.html", built), "utf8");
  for (const text of ["Invoke an agent.", "Deafening Blast", "What should it do first?"]) assert.ok(html.includes(text), text);
});

test("three keys and R cast a spell in the built module", async () => {
  const { edits, press } = await open();
  for (const key of "QWE") press(key);
  assert.match(edits(), /^place\t\.lp-console-slots\t2\t/m);
  press("R");
  assert.match(edits(), /^fill\t\[role="status"\]\t\tDeafening Blast, with BoxCompute, Claude Code and Terminal\. .+$/m);
  press("X");
  assert.equal(edits(), "");
});

test("the scene builds and draws in the built module", async () => {
  const { wasm, page, edits } = await open();
  wasm.kael_stage(page, 0, 1200, 700, 1);
  while (wasm.kael_build(page));
  wasm.kael_begin(page);
  assert.equal(wasm.kael_start(page, 0), 1);
  wasm.kael_tick(page, 16);
  assert.ok(wasm.kael_drawing(page) > 0);
  assert.match(edits(), /^set\t#top\tdata-ready\ttrue$/m);
});
