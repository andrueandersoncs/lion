import { strict as ensure } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transpile } from "typescript";
import { diagnose } from "../../../packages/metrics/src/check-core-overlay.ts";

const path = "packages/core/src/logic/symbolic-obligations.ts";
const text = readFileSync(path, "utf8");
ensure.deepEqual(
  diagnose(process.cwd(), new Map([[path, text]])).diagnostics,
  []
);
for (const value of [true, false]) {
  const changed = text.replace(
    `readonly satisfiable: ${value}`,
    `readonly satisfiable: ${!value}`
  );
  ensure.notEqual(text, changed);
  ensure.equal(transpile(text), transpile(changed));
  const { diagnostics } = diagnose(process.cwd(), new Map([[path, changed]]));
  ensure(diagnostics.some(([, file]) => file === path));
  console.log(
    JSON.stringify({
      erased: value,
      identicalJavaScript: true,
      typeErrors: diagnostics
        .filter(([, file]) => file === path)
        .map(([code]) => code),
    })
  );
}
