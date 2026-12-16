import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";
import { implementation as witness } from "../witness/migrate.mjs";
import { checker, erase, lowFirst, optimizer } from "./compile.mjs";
import { choice, lowerPrices } from "./rule.mjs";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
export const files = [optimizer, checker].map((f) => `packages/core/${f}`);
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
  const parent = witness(data);
  const baseline = parent.cost.after;
  const before = {},
    after = {},
    raw = {},
    holes = {};
  const changes = {};
  const rivals = {
    combine: lowFirst,
    cost: { ...choice, edges: choice.edges.map(([a, b]) => [a, b, false]) },
    terminals: { ...choice, terminals: choice.terminals.toReversed() },
    order: { ...choice, edges: choice.edges.toReversed() },
  };
  for (const [i, name] of files.entries()) {
    const keep = i === 0;
    const current = readFileSync(name, "utf8");
    before[name] = data.programs[name];
    after[name] = erase(before[name], keep);
    raw[name] = current;
    holes[name] = erase(current, keep);
    invariant.ok(lowerPrices(holes[name]) === current);
    for (const [k, r] of Object.entries(rivals)) {
      if (lowerPrices(holes[name], r) !== current) {
        changes[k] ??= [];
        changes[k].push(name);
      }
    }
  }
  for (const k of Object.keys(rivals)) {
    invariant.deepEqual(changes[k], files);
  }
  const original = data.files["generate.mjs"];
  const body = "link(lower(compile(project(text)), answers), mapping)";
  invariant.equal(original.split(body).length, 2);
  const added = {
    "generate.mjs": `import {lowerPrices} from "./rule.mjs";\n${original.replace(body, `lowerPrices(${body})`)}`,
    "rule.mjs": read("rule.mjs"),
  };
  Object.assign(data.files, added);
  Object.assign(data.programs, after);
  const count = (o, re) =>
    Object.values(o).reduce((n, s) => n + (s.match(re) ?? []).length, 0);
  const apps = /\$ask\w+\(/g;
  const removed = count(before, apps) - count(after, apps);
  invariant.equal(removed, 2);
  const uses = count(after, /\$price\(/g);
  invariant.equal(uses, 4);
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
    changes,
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
      migration: charge({
        "migrate.mjs": read("migrate.mjs"),
        "compile.mjs": read("compile.mjs"),
      }),
    },
  };
}
