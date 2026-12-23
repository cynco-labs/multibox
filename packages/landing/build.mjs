import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sourceHash } from "../../scripts/blood-source-hash.mjs";

const here = import.meta.dirname;
const out = join(here, "../../apps/web/src/components/landing");
const scratch = mkdtempSync(join(tmpdir(), "landing-"));
const printer = join(scratch, "print");
const blood = (...args) => execFileSync("blood", args, { cwd: here, stdio: "inherit" });

try {
  blood("test", ".");
  blood("build", "landing.open", "--target", "wasm32-unknown-unknown", "--emit", "cdylib", "--opt", "z", "-o", join(out, "landing.wasm"));
  blood("build", "landing.print.main", "-o", printer);
  writeFileSync(join(out, "page.html"), execFileSync(printer));
  writeFileSync(join(here, "built.txt"), `${sourceHash(here)}\n`);
} finally {
  rmSync(scratch, { recursive: true });
}
