import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { sourceHash } from "../../scripts/blood-source-hash.mjs";

const here = import.meta.dirname;
const CONVEX_NAME = /(?:\.watch\(|\.save(?:_as)?\(|\.run\(\.\w+, |const \w+: str = )"(\w+):(\w+)"/g;

test("the built module matches the Blood sources: run `pnpm --filter @kael/app generate` if not", () => {
  assert.equal(readFileSync(new URL("built.txt", import.meta.url), "utf8").trim(), sourceHash(here));
});

test("every Convex function a screen names exists", () => {
  const named = new Set();
  for (const file of readdirSync(here)) {
    if (!/\w\.blood$/.test(file) || file.endsWith("_tests.blood")) continue;
    for (const [, module, name] of readFileSync(new URL(file, import.meta.url), "utf8").matchAll(CONVEX_NAME)) named.add(`${module}:${name}`);
  }
  assert.ok(named.size > 0);
  for (const reference of named) {
    const [module, name] = reference.split(":");
    const source = readFileSync(new URL(`../backend/convex/${module}.ts`, import.meta.url), "utf8");
    assert.match(source, new RegExp(`^export const ${name} = (query|mutation|action)\\(`, "m"), reference);
  }
});
