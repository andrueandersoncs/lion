import invariant from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inventory } from "../implicit/inventory.mjs";
import { emit, system } from "../implicit/system.mjs";
import { census, typescript } from "../match/census.mjs";
import { sum } from "../parity/cost.mjs";
import { derive, questions } from "./derive.mjs";

// Migration only. Each row identifies the complete set of erased terms
// on a particular line in the pinned input. None of this file is shipped.
const masks = {
  "evaluation/special-forms/logic": { 1024: /"or"/g },
  "logic/model": { 782: /"or"/g },
  "modules/array": { 150: /true/g, 185: /true/g, 186: /false/g },
  "logic/symbolic": {
    1181: /\b(?:or|and|FALSE|TRUE)\b/g,
    2114: /\band\b/g,
    2116: /TRUE/g,
    2118: /FALSE/g,
    2122: /\bor\b/g,
    2124: /FALSE/g,
    2126: /TRUE/g,
    2544: /\b(?:and|TRUE)\b/g,
    2548: /\b(?:or|FALSE)\b/g,
    3277: /false/g,
    3420: /true/g,
    3708: /true/g,
    3716: /false/g,
  },
};
const flip = {
  and: "or",
  or: "and",
  true: "false",
  false: "true",
  TRUE: "FALSE",
  FALSE: "TRUE",
  '"or"': '"and"',
};
const modules = ["law.mjs", "derive.mjs", "generate.mjs"];
export function transform() {
  const { core, tool, specs, other } = inventory();
  const changed = {},
    modes = {};
  const programs = { ...core, ...tool };
  const sources = Object.fromEntries(
    modules.map((name) => [
      name,
      readFileSync(join(import.meta.dirname, name), "utf8"),
    ])
  );
  for (const [module, lines] of Object.entries(masks)) {
    const path = `packages/core/src/${module}.ts`;
    const raw = core[path],
      parts = raw.split("\n");
    const expected = [];
    for (const [n, re] of Object.entries(lines)) {
      const text = parts[n - 1];
      const begin = partsToOffset(raw, n);
      const line = text.replace(re, (term, index) => {
        expected.push({ index: index + begin, value: term });
        return "$law";
      });
      invariant.notEqual(line, text, `${module} line ${n}`);
      parts[n - 1] = line;
    }
    const erased = parts.join("\n");
    const { code, slots } = derive(erased);
    invariant.deepEqual(slots, expected);
    invariant.ok(code === raw);
    for (const { index, value } of slots) {
      invariant.ok(flip[value]);
      const wrong =
        code.slice(0, index) + flip[value] + code.slice(index + value.length);
      invariant.notEqual(wrong, raw);
    }
    for (const name of Object.keys(questions)) {
      const revised = { ...questions, [name]: !questions[name] };
      if (name === "and" || name === "or") {
        revised.and = false;
        revised.or = true;
      }
      const next = derive(erased, revised);
      const delta = slots.filter(
        ({ value }, i) => next.slots[i].value !== value
      ).length;
      const label = name === "and" || name === "or" ? "connectives" : name;
      modes[label] ??= {};
      modes[label][module] = delta;
    }
    changed[module] = slots;
    programs[path] = erased;
  }
  const before = census();
  const ts = typescript(programs),
    compilation = typescript(sources),
    migration = typescript({
      "system.mjs": readFileSync(import.meta.filename, "utf8"),
    });
  const cost = {
    before: before.raw,
    after: sum(ts.raw, compilation.raw, before.specRaw, before.other),
    baseline: before.implementation.total,
    sites: ts.total + compilation.total + before.specs.total,
    compiler: compilation.total,
    migration: migration.total,
    inputs: Object.keys(questions).length,
  };
  return {
    data: {
      modules,
      compilerRoot: import.meta.dirname,
      programs,
      shared: { ...specs, ...other },
    },
    summary: { changed, modes, cost },
  };
}
function partsToOffset(raw, n) {
  return (
    raw
      .split("\n")
      .slice(0, n - 1)
      .join("\n").length + 1
  );
}
export function build() {
  const { data, summary } = transform();
  return { ...summary, built: system(data) };
}
if (import.meta.main) {
  const { data, summary } = transform();
  if (process.argv[2] === "emit") {
    const destination = resolve(process.argv[3]);
    mkdirSync(destination);
    console.log(JSON.stringify(emit(destination, data)));
  } else {
    console.log(JSON.stringify(summary));
  }
}
