import invariant from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inventory } from "../implicit/inventory.mjs";
import { emit, system } from "../implicit/system.mjs";
import { census, typescript } from "../match/census.mjs";
import { measure, sum } from "../parity/cost.mjs";
import { loop } from "./first.mjs";
import { generate } from "./generate.mjs";
import plans from "./plans.json";

const modules = ["first.mjs", "generate.mjs", "plans.json"];
const path = "packages/core/src/logic/symbolic.ts";
const ranges = {
  match: [2286, 2303],
  cond: [2402, 2434],
  find: [3289, 3302],
  indexOf: [3336, 3346],
};
const read = (name) => readFileSync(join(import.meta.dirname, name), "utf8");
export function material() {
  const { core, tool, specs, other } = inventory();
  const programs = { ...core, ...tool },
    lines = core[path].split("\n");
  const regions = {};
  for (const [key, [from, to]] of Object.entries(ranges)) {
    const body = lines.slice(from - 1, to);
    const pad = body[0].match(/^ */)[0];
    const code = body.map((s) => s.slice(pad.length)).join("\n");
    invariant.equal(loop(plans[key]), code);
    regions[`${key}.ts`] = code;
    lines[from - 1] = `${pad}$first("${key}");`;
    for (let i = from; i < to; i++) {
      lines[i] = null;
    }
  }
  programs[path] = lines.filter((x) => x !== null).join("\n");
  invariant.ok(generate(programs[path], plans) === core[path]);
  return {
    data: {
      programs,
      shared: { ...specs, ...other },
      compilerRoot: import.meta.dirname,
      modules,
    },
    regions,
  };
}
if (import.meta.main) {
  const { data, regions } = material();
  if (process.argv[2] === "emit") {
    const destination = resolve(process.argv[3]);
    mkdirSync(destination);
    console.log(JSON.stringify(emit(destination, data)));
  } else {
    console.log(JSON.stringify(typescript(regions)));
  }
}

// Give one application to each site, charge both mode flags, and count
// all test and handler code retained inside plan strings. The host compiler
// also contains residual strings. Bound them by re-parsing every distinct
// loop shape, then charge the generator's own code separately.
export function cost(data, regions) {
  const before = census(),
    body = typescript(data.programs);
  const raw = typescript(regions);
  const params = {},
    shells = {};
  for (const [name, plan] of Object.entries(plans)) {
    params[`${name}.ts`] =
      `for (${plan.bind}) {\n${plan.test}\n${plan.project}\n}`;
    shells[`${name}.ts`] = loop({
      ...plan,
      bind: "const item of items",
      test: "",
      project: "",
      predicate: "answer",
    });
  }
  const args = typescript(params),
    frames = typescript(shells);
  const tools = typescript({
    "first.mjs": read("first.mjs"),
    "generate.mjs": read("generate.mjs"),
  });
  const planCost = measure("plans.json", read("plans.json"));
  const uses = Object.keys(plans).length;
  invariant.equal(raw.total, before.ts.total - body.total);
  invariant.equal(uses, 4);
  const flags = 2 * uses;
  const handlers = args.total - uses;
  const perPolicy = Object.fromEntries(
    Object.entries(shells).map(([k, s]) => [k, typescript({ [k]: s }).total])
  );
  const sumShapes = Object.values(perPolicy).reduce((a, b) => a + b, 0);
  invariant.equal(sumShapes, frames.total);
  invariant.equal(raw.total, handlers + frames.total);
  // Count even the policy choices which are decided at build time. Within
  // the family show a range from sharing every common instruction to none.
  const local = handlers + uses + flags + Math.max(...Object.values(perPolicy));
  const separate = handlers + uses + flags + sumShapes;
  const base = body.total + before.specs.total + tools.total;
  const total = sum(
    body.raw,
    before.specRaw,
    before.other,
    tools.raw,
    planCost
  );
  return {
    before: before.raw,
    total,
    regions: raw.raw,
    sites: raw.total,
    handlers,
    perPolicy,
    flags,
    uses,
    local,
    separate,
    tools: tools.total,
    baseline: before.implementation.total,
    after: [base + local, base + separate],
    extraParsedNodes: args.raw.nodes + frames.raw.nodes,
  };
}
export function build() {
  const { data, regions } = material();
  return { score: cost(data, regions), built: system(data) };
}
