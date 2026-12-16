import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loop } from "./first.mjs";

export function generate(body, plans, emit = loop) {
  const pending = new Set(Object.keys(plans));
  const out = body.replace(/^( *)\$first\("(\w+)"\);$/gm, (_, spaces, key) => {
    if (!pending.delete(key)) {
      throw new Error("Unknown or repeated search");
    }
    return emit(plans[key])
      .split("\n")
      .map((s) => spaces + s)
      .join("\n");
  });
  if (pending.size || out.includes("$first(")) {
    throw new Error("Unmatched search");
  }
  return out;
}
if (import.meta.main) {
  const target = process.argv[2];
  mkdirSync(target);
  cpSync(join(import.meta.dirname, "input"), target, { recursive: true });
  const path = join(target, "packages/core/src/logic/symbolic.ts");
  writeFileSync(
    path,
    generate(
      readFileSync(path, "utf8"),
      JSON.parse(readFileSync(join(import.meta.dirname, "plans.json"), "utf8"))
    )
  );
}
