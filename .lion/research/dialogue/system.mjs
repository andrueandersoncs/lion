// Use the complete COMMIT source, with SEED replacing its old bootstrap.
// Keep the public core unchanged. Charge the new dialogue service as well.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { prepare } from "../commit/system.mjs";
import { typescript } from "../match/census.mjs";
import { cost } from "../signs/cost.mjs";
import { system } from "../signs/system.mjs";

export const read = (name) =>
  readFileSync(join(import.meta.dirname, name), "utf8");
const total = (x, y, sign = 1) =>
  Object.fromEntries(Object.keys(x).map((k) => [k, x[k] + sign * y[k]]));
export function price(src) {
  const c = typescript(src);
  return {
    nodes: c.raw.nodes,
    sites: c.total,
    conservative: c.total,
    bytes: c.raw.bytes,
  };
}
export function assemble(base = prepare()) {
  const original = cost(base);
  const service = {
    "dialogue.mjs": read("dialogue.mjs").replace(
      "../maxima/language.mjs",
      "./regions.mjs"
    ),
    "regions.mjs": read("../maxima/language.mjs"),
    "lion.mjs": read("lion.mjs").replace(
      "@lionlang/core",
      "./packages/core/dist/index.mjs"
    ),
    "client.mjs": read("client.mjs"),
  };
  invariant.ok(!JSON.stringify(service).includes("@lionlang/core"));
  const gen = base.all["generate.mjs"];
  const program =
    gen +
    `\nfor(const file of ${JSON.stringify(Object.keys(service))}) cpSync(join(import.meta.dirname,file),join(target,file));\n`;
  const driver = (s) => price({ "generate.mjs": s });
  const overhead = total(driver(program), driver(gen), -1);
  const engine = price(service);
  const full = total(original.after, total(engine, overhead));
  const comparison = { original, engine, overhead, full };
  const files = { ...base.all, ...service, "generate.mjs": program };
  return { base, pack: { input: {} }, files, comparison };
}
export async function build(data, destination) {
  const outcome = await system(data, destination);
  for (const name of ["dialogue", "regions", "lion", "client"]) {
    const file = `${name}.mjs`;
    invariant.equal(
      readFileSync(join(destination, "restored", file), "utf8"),
      data.files[file]
    );
  }
  return outcome;
}
if (import.meta.main) {
  const data = assemble();
  invariant.ok(process.argv[2], "Supply a new directory");
  const result = await build(data, process.argv[2]);
  console.log(JSON.stringify({ cost: data.comparison, ...result }));
}
