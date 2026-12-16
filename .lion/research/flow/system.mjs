import invariant from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inventory } from "../implicit/inventory.mjs";
import { emit, system } from "../implicit/system.mjs";
import { census, typescript } from "../match/census.mjs";
import { sum } from "../parity/cost.mjs";
import { generate } from "./generate.mjs";

const path = "packages/core/src/logic/model.ts";
const ranges = {
  direct: [2644, 2725],
  groups: [3501, 3511],
  ordered: [3573, 3587],
  atom: [3601, 3675],
  prefix: [3689, 3729],
};
const source = () =>
  readFileSync(join(import.meta.dirname, "generate.mjs"), "utf8");
export function material() {
  const { core, tool, specs, other } = inventory();
  const programs = { ...core, ...tool },
    lines = core[path].split("\n");
  const regions = {};
  for (const [key, [from, to]] of Object.entries(ranges)) {
    const body = lines.slice(from - 1, to);
    const pad = body[0].match(/^ */)[0];
    const code = body.map((s) => s.slice(pad.length)).join("\n");
    regions[`${key}.ts`] = code;
    lines[from - 1] = `${pad}$push("${key}");`;
    for (let i = from; i < to; i++) {
      lines[i] = null;
    }
  }
  programs[path] = lines.filter((x) => x !== null).join("\n");
  const out = generate(programs[path]).split("\n");
  const raw = core[path].split("\n");
  for (const [i, s] of out.entries()) {
    invariant.equal(s, raw[i], String(i + 1));
  }
  invariant.equal(out.length, raw.length);
  return {
    data: {
      programs,
      shared: { ...specs, ...other },
      compilerRoot: import.meta.dirname,
      modules: ["generate.mjs"],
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

import { load, origins } from "./origins.mjs";
export async function score({ data, regions }) {
  const generated = source();
  const audit = await origins(generated, regions);
  const before = census(),
    old = typescript(regions),
    next = typescript(data.programs),
    compiler = typescript({ "generate.mjs": generated });
  const after = sum(next.raw, before.specRaw, before.other, compiler.raw);
  invariant.equal(old.total, before.ts.total - next.total);
  invariant.equal(old.total, audit.count);
  invariant.equal(old.raw.nodes - 10, audit.total);
  const applications = Object.keys(ranges).length;
  const constant = next.total + before.specs.total + compiler.total;
  return {
    before: before.raw,
    raw: after,
    adjusted: after.nodes + audit.nodes,
    regions: old.raw,
    original: before.implementation.total,
    applications,
    compiler: compiler.total,
    controls: constant + audit.sites + applications,
    unshared: constant + audit.count + applications,
    audit,
  };
}
export async function mutations(data) {
  const original = source(),
    body = data.programs[path];
  const good = generate(body);
  const lines = good.split("\n");
  const changes = [];
  for (const [needle, replacement, expected] of [
    ["out.length >= BATCH", "out.length > BATCH", 3],
    ['isForm(literal, "was")', 'isForm(literal, "not")', 2],
    ["literal instanceof Atom", "literal instanceof Object", 2],
    ["ie !== undefined", "ie === undefined", 2],
    ["block !== undefined", "block === undefined", 2],
    ["rows ?? seen(", "rows || seen(", 2],
    ["model.planCache", "model.base", 1],
    ["orderedJoinMatches(", "otherJoinMatches(", 1],
  ]) {
    invariant.equal(original.split(needle).length, 2, needle);
    const mutant = await load(original.replace(needle, replacement));
    const out = mutant.generate(body);
    let count = 0;
    const wanted = lines
      .map((line, i) => {
        if (
          !(
            Object.values(ranges).some(([a, b]) => a <= i + 1 && i + 1 <= b) &&
            line.includes(needle)
          )
        ) {
          return line;
        }
        count++;
        return line.replace(needle, replacement);
      })
      .join("\n");
    invariant.equal(count, expected, needle);
    invariant.ok(wanted !== good && out === wanted, needle);
    changes.push({ needle, count });
  }
  return changes;
}
export async function build() {
  const info = material();
  return {
    cost: await score(info),
    changes: await mutations(info.data),
    built: system(info.data),
  };
}
