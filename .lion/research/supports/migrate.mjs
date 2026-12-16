import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";
import { files, implementation as optima } from "../optima/migrate.mjs";

export { files } from "../optima/migrate.mjs";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
function charge(input, sites = 0) {
  const normalized = Object.fromEntries(
    Object.entries(input).map(([file, source]) => [
      file,
      source
        .replace(/\$handler\((\d)\)/g, "$handler$1,")
        .replace(/\| \$role\((\w+)\)/g, "| $role$1"),
    ])
  );
  const c = typescript(normalized);
  return {
    nodes: c.raw.nodes,
    bytes: Object.values(input).reduce((n, v) => n + Buffer.byteLength(v), 0),
    sites: c.total + sites,
  };
}

export function implementation(data) {
  const parent = optima(data),
    baseline = parent.cost.after;
  const old = data.files["generate.mjs"];
  const algebra = read("../conflict/language.mjs");
  const body = algebra.slice(
    algebra.indexOf("const ids"),
    algebra.indexOf("// Each answer is defeated")
  );
  invariant.ok(body.includes("export const product"));
  const added = {
    "generate.mjs": `import {certify} from "./reader.mjs";
${old}
const checked = {};
for(const path of ["src/modules/planning/optimize.ts","src/modules/planning/check-cuts.ts"]){
 checked[path]=readFileSync(join(target,"packages/core",path),"utf8");
}
certify(checked);
`,
    "reader.mjs": read("reader.mjs").replace(
      "../conflict/language.mjs",
      "./algebra.mjs"
    ),
    "algebra.mjs": body,
  };
  Object.assign(data.files, added);
  const cost = charge(added),
    former = charge({ "generate.mjs": old });
  const map = (f) =>
    Object.fromEntries(Object.keys(baseline).map((k) => [k, f(k)]));
  const delta = map((k) => cost[k] - former[k]);
  const result = map((k) => baseline[k] + delta[k]);
  return {
    parent,
    changes: files,
    cost: {
      baseline,
      delta,
      after: result,
      strict: result.sites + 32,
      expandedNodes: parent.cost.expandedNodes + delta.nodes,
      cost,
      former,
      conservative:
        charge({
          "conflict.mjs": algebra,
          "game.mjs": read("../strategy/game.mjs"),
        }).nodes - charge({ "algebra.mjs": body }).nodes,
      migration: charge({ "migrate.mjs": read("migrate.mjs") }),
    },
  };
}
