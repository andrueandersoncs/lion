import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";
import { implementation as optima } from "../optima/migrate.mjs";
import { interpret } from "../seed/seed.mjs";
import { derive } from "./order.mjs";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
export const files = ["aggregates", "symbolic", "window-segment-tree"].map(
  (n) => `packages/core/src/logic/${n}.ts`
);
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

export const path = "specs/aggregate-kernel.lion.json";
export function reversed(spec) {
  const copy = structuredClone(spec);
  const tie = copy.functions.find((f) => f.name === "prefersByKey").body[2][2];
  invariant.deepEqual(tie, ["number/lessThan", "valueOrder", 0]);
  tie[0] = "number/greaterThan";
  return copy;
}
function remove(text, i, parts) {
  const out = text;
  let s = out;
  const slot = (id) => `$winner("${id}")`;
  function replace(old, edited) {
    invariant.equal(s.split(old).length, 2, old);
    s = s.replace(old, () => edited);
  }
  if (i === 0) {
    for (const k of ["min", "max"]) {
      replace(`byKey(${parts[k]})`, `byKey(${slot(k)})`);
    }
  } else if (i === 1) {
    for (const k of ["low", "high"]) {
      const call = (arg) => `argExtremumSync(list as Sym, name, ${arg}, ctx)`;
      replace(call(parts[k]), call(slot(k)));
    }
    replace(parts.payload, slot("payload"));
    replace(
      s.includes('$askChooseLess(index, at, ">", ">=")')
        ? '$askChooseLess(index, at, ">", ">=")'
        : parts.guard,
      slot("guard")
    );
  } else {
    const dir = '$askChooseSame(kind, "argMax", keyCmp, -1 * keyCmp)';
    replace(s.includes(dir) ? dir : parts.window, slot("window"));
    replace(parts.tie, slot("tie"));
  }
  return s;
}
export function implement(data) {
  const parent = optima(data);
  const baseline = parent.cost.after;
  const spec = JSON.parse(readFileSync(path, "utf8"));
  const normal = derive(spec, interpret);
  const reverse = derive(reversed(spec), interpret);
  const before = {},
    after = {},
    raw = {},
    holes = {};
  const changed = [];
  for (const [i, name] of files.entries()) {
    before[name] = data.programs[name];
    after[name] = remove(before[name], i, normal.parts);
    raw[name] = readFileSync(name, "utf8");
    holes[name] = remove(raw[name], i, normal.parts);
    invariant.ok(normal.lower(holes[name]) === raw[name]);
    if (reverse.lower(holes[name]) !== raw[name]) {
      changed.push(name);
    }
  }
  invariant.deepEqual(changed, files.slice(1));
  const original = data.files["generate.mjs"];
  const body =
    "lowerPrices(link(lower(compile(project(text)), answers), mapping))";
  invariant.equal(original.split(body).length, 2);
  const start = `import {interpret} from "./input/packages/metrics/src/seed.mjs";\nimport {derive} from "./order.mjs";\nimport kernel from "./input/${path}";\nconst winner=derive(kernel,interpret);\n`;
  const added = {
    "generate.mjs": start + original.replace(body, `winner.lower(${body})`),
    "order.mjs": read("order.mjs"),
  };
  Object.assign(data.files, added);
  Object.assign(data.programs, after);
  const count = (o, re) =>
    Object.values(o).reduce((n, s) => n + (s.match(re) ?? []).length, 0);
  const apps = /\$ask\w+\(/g;
  const removed = count(before, apps) - count(after, apps);
  const uses = count(after, /\$winner\(/g);
  invariant.equal(removed, 2);
  invariant.equal(uses, 8);
  const emitted = charge(raw).sites - charge(holes).sites;
  const prior = charge(before, removed),
    retained = charge(after);
  const cost = charge(added, uses + emitted),
    former = charge({ "generate.mjs": original });
  const map = (f) =>
    Object.fromEntries(Object.keys(baseline).map((k) => [k, f(k)]));
  const delta = map((k) => retained[k] - prior[k] + cost[k] - former[k]);
  const result = map((k) => baseline[k] + delta[k]);
  return {
    parent,
    changed,
    cost: {
      baseline,
      delta,
      after: result,
      strict: result.sites + 32,
      uses,
      emitted,
      removed,
      cost,
      former,
      retained,
      prior,
      expandedNodes: result.nodes + charge(raw).nodes - charge(holes).nodes,
      migration: charge({ "assemble.mjs": read("assemble.mjs") }),
    },
  };
}
