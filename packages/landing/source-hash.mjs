import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function sourceHash() {
  const hash = createHash("sha256");
  for (const name of readdirSync(import.meta.dirname).toSorted()) {
    if (/\w\.blood$/.test(name)) hash.update(name).update("\0").update(readFileSync(join(import.meta.dirname, name)));
  }
  return hash.digest("hex");
}
