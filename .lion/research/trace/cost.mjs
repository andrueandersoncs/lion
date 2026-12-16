import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { typescript } from "../match/census.mjs";
import { measure } from "../parity/cost.mjs";
import { patch } from "./public.mjs";

const file = "packages/core/src/modules/planning/make-true.ts",
  json = file.replace(".ts", ".json");
const implementation = fileURLToPath(
  new URL("./language.mjs", import.meta.url)
);
const source = readFileSync(file, "utf8"),
  input = readFileSync(json, "utf8"),
  program = readFileSync(implementation, "utf8");

function size(files, data) {
  const counted = typescript(files),
    extra = data ? measure(json, data) : null;
  return {
    sites: counted.total,
    nodes: counted.raw.nodes + (extra?.nodes ?? 0),
    bytes: counted.raw.bytes + (extra?.bytes ?? 0),
  };
}
export function cost() {
  const live = patch(source, "candidate").replace(
    implementation,
    "./language.mjs"
  );
  const full = { "make-true.ts": live, "language.mjs": program };
  const minimum = {
    "make-true.ts": live.replace("reconstruct, repeat", "reconstruct"),
    "language.mjs": program.slice(0, program.indexOf("export const repeat =")),
  };
  invariant.ok(minimum["language.mjs"].includes("export const reconstruct ="));
  const operators = {};
  function scan(x) {
    if (!Array.isArray(x)) {
      return;
    }
    if (
      typeof x[0] === "string" &&
      [
        "cond",
        "and",
        "or",
        "not",
        "value/null?",
        "number/lessThan",
        "=",
        "array/includes?",
      ].includes(x[0])
    ) {
      operators[x[0]] = (operators[x[0]] ?? 0) + 1;
    }
    for (const y of x) {
      scan(y);
    }
  }
  scan(JSON.parse(input));
  return {
    original: size({ [file]: source }, input),
    loaded: size(full),
    candidate: size(minimum),
    json: measure(json, input),
    operators,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(cost()));
}
