// Mount exactly one replacement in the real Lion planner factory. The
// relative imports of the other modules resolve to the original files.
// No writing in the production tree or runtime substitution of results.
import invariant from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve("packages/core/src/modules/planning");
export async function link(module = join(import.meta.dirname, "model.mjs")) {
  const tmp = mkdtempSync(join(tmpdir(), "lion-planner-"));
  try {
    const src = readFileSync(join(root, "make-true.ts"), "utf8");
    invariant.equal(src.split('from "./lineage.ts"').length, 2);
    const target = join(tmp, "make-true.ts");
    const text = src.replace(
      /from "(\.[^"]+|@\/errors\/evaluation)"/g,
      (_, name) => {
        if (name === "./lineage.ts") {
          return `from ${JSON.stringify(module)}`;
        }
        const path = name.startsWith("@/")
          ? resolve(root, "../../errors/evaluation.ts")
          : resolve(root, name);
        return `from ${JSON.stringify(path)}`;
      }
    );
    writeFileSync(target, text, { flag: "wx" });
    return (await import(target)).createPlanner;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
