// One-time export and inspection utility. The compiler receives only the
// erased tree and explicit exceptions. It has no migration or legacy data.
import invariant from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { assemble } from "../../parity/build.mjs";
import { elaborate, readTypes } from "./compile.mjs";
import { migrate } from "./migrate.mjs";

const [op, root] = process.argv.slice(2);
invariant.ok(root, "supply a fresh directory");
const base = resolve(root);
const core = join(base, "core");
const overrides = join(base, "correction.json");
if (op === "export") {
  const { erased, errors } = migrate();
  mkdirSync(base);
  assemble(core, erased);
  copyFileSync(
    join(import.meta.dirname, "compile.mjs"),
    join(base, "compile.mjs")
  );
  writeFileSync(overrides, `${JSON.stringify(errors)}\n`, { flag: "wx" });
} else if (op === "check") {
  const out = elaborate(
    readTypes(core),
    JSON.parse(readFileSync(overrides, "utf8"))
  );
  for (const [name, value] of Object.entries(out)) {
    invariant.equal(value, readFileSync(join("packages/core", name), "utf8"));
  }
  console.log(JSON.stringify({ files: Object.keys(out).length }));
} else {
  throw new Error("expected export or check");
}
