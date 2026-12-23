import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { sourceHash } from "../../scripts/blood-source-hash.mjs";

const here = import.meta.dirname;
const out = join(here, "../../apps/web/src/blood/app.wasm");
const blood = (...args) => execFileSync("blood", args, { cwd: here, stdio: "inherit" });

blood("test", ".");
blood("build", "app.open", "--target", "wasm32-unknown-unknown", "--emit", "cdylib", "--opt", "z", "-o", out);
writeFileSync(join(here, "built.txt"), `${sourceHash(here)}\n`);
