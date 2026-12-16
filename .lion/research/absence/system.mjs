import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build, prepare as earlier } from "../commit/system.mjs";
import { typescript } from "../match/census.mjs";
import { measure } from "../parity/cost.mjs";
import { migrate } from "./migrate.mjs";

const code = (name) => readFileSync(resolve(import.meta.dirname, name), "utf8");
const cost = (files) => {
  const s = typescript(files);
  return { nodes: s.raw.nodes, sites: s.total, bytes: s.raw.bytes };
};
export function prepare(base = earlier()) {
  const { before, after, variants, programs } = migrate(base);
  const old = base.all["generate.mjs"];
  const generator = old
    .replace(
      "import {expand}",
      'import {project} from "./project.mjs";\nimport request from "./request.json" with {type:"json"};\nimport {expand}'
    )
    .replace("expand(text,rules)", "expand(project(text,request),rules)");
  invariant.ok(generator.includes("project(text,request)"));
  const files = {
    "project.mjs": code("project.mjs").replace(
      "../commit/compile.mjs",
      "./compile.mjs"
    ),
    "search.mjs": code("search.mjs"),
    "generate.mjs": generator,
  };
  const spec = code("request.json");
  const all = {
    ...base.all,
    ...files,
    "request.json": spec,
    "premise.mjs": code("premise.mjs"),
  };
  const original = cost({ ...before, "generate.mjs": old }),
    replacement = cost({ ...after, ...files });
  const form = measure("request.json", spec);
  const uses = Object.values(after).flatMap((s) =>
    Array.from(s.matchAll(/\$seek\.(\w+)\(/g), (m) => m[1])
  );
  const roles = [...new Set(uses)].sort();
  invariant.deepEqual(roles, [
    "bound",
    "count",
    "deny",
    "dependency",
    "family",
    "reason",
    "truth",
  ]);
  const { reference, after: retained } = base.record;
  const extra =
    replacement.sites - original.sites + uses.length + roles.length + 1;
  // Count each call, each distinct projection (in addition to the cases
  // in the compiler), and the one independent question. The stricter
  // sensitivity also charges for each former policy still in a lowering.
  const absent = {
    nodes: retained.nodes + replacement.nodes - original.nodes + form.nodes,
    bytes: retained.bytes + replacement.bytes - original.bytes + form.bytes,
    sites: retained.sites + extra,
    conservative: retained.conservative + extra + uses.length,
  };
  const client = cost({ "premise.mjs": all["premise.mjs"] });
  const scoped = {
    nodes: absent.nodes + client.nodes,
    bytes: absent.bytes + client.bytes,
    sites: absent.sites + client.sites + 1,
    conservative: absent.conservative + client.sites + 1,
  };
  const tool = cost({ "migrate.mjs": code("migrate.mjs") });
  const migration = Object.fromEntries(
    Object.entries(tool).map(([k, v]) => [k, v + base.record.migration[k]])
  );
  return {
    programs,
    all,
    variants,
    cost: {
      original,
      replacement,
      roles,
      uses,
      extra,
      modules: Object.keys(before).sort(),
      reference,
      retained,
      absent,
      client,
      scoped,
      migration,
    },
  };
}
export { build } from "../commit/system.mjs";

if (import.meta.main) {
  const task = prepare();
  const dest =
    process.argv[2] === "emit" ? resolve(process.argv[3]) : undefined;
  console.log(
    JSON.stringify({ cost: task.cost, ...(await build(task, dest)) })
  );
}
