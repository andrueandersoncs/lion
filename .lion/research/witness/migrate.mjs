import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { implementation as bounds } from "../bounds/migrate.mjs";
import { typescript } from "../match/census.mjs";
import { forms, link, slots } from "./connectives.mjs";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const names = [
  "fit",
  "listing",
  "symbols",
  "symbolic",
  "json-schema",
  "inclusion",
];
export const files = names.map((name) => `packages/core/src/logic/${name}.ts`);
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

const marker = (key) => `$witness("${key}")`;

export function erase(s, where) {
  const labels = slots();
  let text = s;
  for (const [name, all] of [
    ["shared", false],
    ["choice", true],
  ]) {
    if (where === "fit") {
      const key = `${name}Builder`;
      text = text.replace(labels[key], () => `[${marker(key)}]: builder(""`);
    } else {
      if (where === "symbols") {
        const key = `${name}Bound`;
        text = text.replace(labels[key], () => `case ${marker(key)}:`);
      }
      const key =
        where === "listing" ? (all ? "allSources" : "oneSource") : name;
      text = text.replaceAll(labels[name], () => marker(key));
    }
  }
  invariant.ok(
    !(text.includes('"schema/anyOf"') || text.includes('"schema/allOf"'))
  );
  invariant.equal(link(text, labels) === s, true, where);
  return text;
}

export const opposite = () => slots({ anyOf: forms.allOf, allOf: forms.anyOf });
export function implementation(data) {
  const parent = bounds(data),
    baseline = parent.cost.after;
  const before = {},
    after = {},
    standard = slots(),
    reversed = opposite();
  const changes = { swapped: [], damaged: [], uses: {} };
  let uses = 0;
  for (const [i, path] of files.entries()) {
    const key = names[i],
      original = readFileSync(path, "utf8"),
      coded = erase(original, key);
    before[path] = data.programs[path];
    after[path] = erase(before[path], key);
    if (link(coded, reversed) !== original) {
      changes.swapped.push(key);
    }
    const markers = [...coded.matchAll(/\$witness\("(\w+)"\)/g)].map(
      ([, k]) => k
    );
    changes.uses[key] = markers;
    for (const k of new Set(markers)) {
      const altered = link(coded, { ...standard, [k]: reversed[k] });
      invariant.ok(altered !== original, k);
      changes.damaged.push([key, k]);
    }
    uses += markers.length;
    invariant.equal(markers.length, after[path].match(/\$witness\(/g).length);
  }
  const old = data.files["generate.mjs"],
    target = "lower(compile(project(text)), answers)";
  invariant.equal(old.split(target).length, 2);
  const added = {
    "generate.mjs": `import {slots,link} from "./connectives.mjs";
const mapping = slots();
${old.replace(target, `link(${target}, mapping)`)}`,
    "connectives.mjs": read("connectives.mjs").replace(
      "../bounds/questions.mjs",
      "./questions.mjs"
    ),
  };
  // Re-charge every original control that was removed with its region.
  // Unchanged uses of earlier stages remain charged by the parent.
  const prior = charge(before),
    retained = charge(after);
  const emitted = prior.sites - retained.sites;
  const count = (o) =>
    Object.values(o).reduce(
      (n, s) => n + (s.match(/\$ask\w+\(/g) ?? []).length,
      0
    );
  invariant.equal(count(before), count(after));
  const cost = charge(added, uses + emitted),
    former = charge({ "generate.mjs": old });
  const map = (f) =>
    Object.fromEntries(Object.keys(baseline).map((k) => [k, f(k)]));
  const delta = map((k) => retained[k] - prior[k] + cost[k] - former[k]);
  const result = map((k) => baseline[k] + delta[k]);
  Object.assign(data.programs, after);
  Object.assign(data.files, added);
  return {
    cost: {
      baseline,
      delta,
      after: result,
      strict: result.sites + 32,
      uses,
      emitted,
      cost,
      former,
      retained,
      prior,
      migration: charge({ "migrate.mjs": read("migrate.mjs") }),
    },
    changes,
    parent,
  };
}
