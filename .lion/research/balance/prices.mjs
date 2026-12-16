// Replay the original GF.RANK workload, assertions and cost meter. Change
// only the measured solver, checker and the reads of the denial column.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const base = new URL("../rank/prices.mjs", import.meta.url);
let script = readFileSync(base, "utf8");
invariant.equal(
  createHash("sha256").update(script).digest("hex"),
  "0f11f285ff37525bb1d947c127080bc5ef9cb8be6b4a351e9dde07d3cd1ffae5"
);
function change(from, to) {
  invariant.equal(script.split(from).length, 2, from);
  script = script.replace(from, to);
}

change(
  'files("form.mjs", "rank.mjs", "check.mjs")',
  'files("form.mjs", "../balance/balance.mjs")'
);
change(
  'import {solve} from "./rank.mjs"; import {check} from "./check.mjs";',
  'import {solve,check,price as denial} from "../balance/balance.mjs";'
);
// Keep the verified raw pairs in public evidence. Both the sign and
// changes projections consume decoded costs, never the raw magnitude.
change(
  "  const signs = worlds.map(w => {",
  `  const decoded = tables.map((t,i) =>
    t.map(([p,q]) => [p,denial(programs[i],q)]));
  const signs = worlds.map(w => {`
);
change("const [p,q] = tables[w][atom]", "const [p,q] = decoded[w][atom]");
change("changes(tables,worlds,sign", "changes(decoded,worlds,sign");
change(
  "q <= n ? -1 : 0, positive",
  "denial(program,q) <= n ? -1 : 0, positive"
);
// The game uses only the positive column. Keep both independent checkers,
// public certificates, budget and mixed-radix projection unchanged.
script = script.replaceAll("rankCore", "balanceCore");

// Resolve imports of the measurement harness separately from the text
// measured and executed by that harness. No temporary files are needed.
script = script
  .replaceAll("import.meta.url", JSON.stringify(base.href))
  .replace(
    /^import slack from "([^"]+)";/m,
    'import slack from "$1" with {type:"json"};'
  )
  .replace(
    /^import (.+?) from "(\.[^"]+)"/gm,
    (_, names, path) => `import ${names} from "${new URL(path, base).href}"`
  );
const impl = await import(
  `data:text/javascript;base64,${Buffer.from(script).toString("base64")}`
);
export const { earlier, current, left, right, indexed, query, crosscheck } =
  impl;
export function prices() {
  const result = impl.prices();
  invariant.deepEqual(result.matched.previous, {
    nodes: 3227,
    sites: 194,
    bytes: 14_849,
  });
  invariant.deepEqual(result.clauses.previous, {
    nodes: 781,
    sites: 37,
    bytes: 3385,
  });
  return result;
}
if (import.meta.main) {
  console.log(
    JSON.stringify(process.argv[2] === "--crosscheck" ? crosscheck() : prices())
  );
}
