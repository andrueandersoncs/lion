import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build, prepare as earlier } from "../absence/system.mjs";
import { typescript } from "../match/census.mjs";
import { assemble, isolated } from "../parity/build.mjs";
import { measure } from "../parity/cost.mjs";
import { migrate } from "./migrate.mjs";
import roles from "./roles.json" with { type: "json" };

const code = (file) => readFileSync(resolve(import.meta.dirname, file), "utf8");
const cost = (files) => {
  const row = typescript(files);
  return { nodes: row.raw.nodes, bytes: row.raw.bytes, sites: row.total };
};
const sum = (a, b) =>
  Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]]));

export function prepare(base = earlier()) {
  const { before, after, programs, variants, faults } = migrate(base);
  const previous = base.all["generate.mjs"];
  const generate = previous
    .replace(
      "import {project}",
      'import {project as reopen} from "./reopen.mjs";\nimport roles from "./roles.json" with {type:"json"};\nimport {project}'
    )
    .replace("project(text,request)", "project(reopen(text,roles),request)");
  invariant.ok(generate.includes("project(reopen(text,roles),request)"));
  const files = {
    "generate.mjs": generate,
    "reopen.mjs": code("project.mjs").replace(
      "../commit/compile.mjs",
      "./compile.mjs"
    ),
    "role.mjs": code("role.mjs"),
  };
  const all = { ...base.all, ...files, "roles.json": code("roles.json") };
  const original = cost({ ...before, "generate.mjs": previous });
  const replacement = cost({ ...after, ...files });
  const data = measure("roles.json", all["roles.json"]);
  const declarations = Object.keys(roles).length;
  const kinds = new Set(Object.values(roles)).size;
  const law = sum(cost({ "role.mjs": files["role.mjs"] }), {
    nodes: data.nodes,
    bytes: data.bytes,
    sites: declarations + kinds,
  });
  const uses = Object.values(after)
    .flatMap((s) => Array.from(s.matchAll(/\$scope\.(\w+)\(/g), (m) => m[1]))
    .sort();
  invariant.deepEqual(uses, [
    "begin",
    "call",
    "call",
    "cond",
    "match",
    "match",
    "record",
  ]);
  const retained = base.cost.scoped;
  // Keep the previous implementation in full except the rewritten sites
  // and loader. Charge each declared binding, kind and application. Also
  // price the old site-specific decisions again in the sensitivity check.
  const extra =
    replacement.sites - original.sites + declarations + kinds + uses.length;
  const scoped = {
    nodes: retained.nodes + replacement.nodes - original.nodes + data.nodes,
    bytes: retained.bytes + replacement.bytes - original.bytes + data.bytes,
    sites: retained.sites + extra,
    conservative: retained.conservative + extra + uses.length,
  };
  const migration = sum(
    base.cost.migration,
    cost({ "migrate.mjs": code("migrate.mjs") })
  );
  const compiled = cost(before),
    applied = cost(after);
  return {
    programs,
    all,
    variants,
    cost: {
      reference: base.cost.reference,
      retained,
      scoped,
      law,
      original,
      replacement,
      compiled,
      applied,
      uses,
      roles,
      faults,
      extra,
      migration,
      modules: Object.keys(before).sort(),
    },
  };
}
export { build } from "../absence/system.mjs";

// Test a common wrong role on the actual public consumer of each decision.
// A hypothetical fact is visible only when the scope is reopened.
export function intervene({ baseline, flipped }) {
  const f = ["flag", "a"];
  const questions = {
    cond: ["cond", [f, 7], ["else", 8]],
    match: ["match", f, [true, ["lambda", ["v"], 7]], ["lambda", ["v"], 8]],
  };
  const programs = Object.values(questions).flatMap((q) =>
    [false, true].flatMap((present) =>
      [false, true].map((inside) => [
        "begin",
        ["relation", "flag", ["id"]],
        ...(present ? [["fact", f]] : []),
        inside ? ["assuming", ["fact", f], q] : q,
      ])
    )
  );
  const run = (files) =>
    isolated((core) => {
      assemble(core, files);
      const script = `import {evalLionSync} from "./src/index.ts";
      console.log(JSON.stringify(${JSON.stringify(programs)}.map(p=>evalLionSync(p))))`;
      return JSON.parse(
        execFileSync("bun", ["-e", script], { cwd: core, encoding: "utf8" })
      );
    });
  const normal = run(baseline),
    discarded = run(flipped);
  invariant.deepEqual(normal, [8, 7, 7, 7, 8, 7, 7, 7]);
  invariant.deepEqual(discarded, new Array(8).fill(8));
  return { normal, discarded };
}

if (import.meta.main) {
  const job = prepare();
  const destination =
    process.argv[2] === "emit" ? resolve(process.argv[3]) : undefined;
  console.log(
    JSON.stringify(
      process.argv[2] === "faults"
        ? intervene(job.variants)
        : { cost: job.cost, ...(await build(job, destination)) }
    )
  );
}
