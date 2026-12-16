import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lion, typescript } from "../match/census.mjs";
import { measure } from "../parity/cost.mjs";
import { charge, cost } from "./cost.mjs";
import { members } from "./law.mjs";
import { api } from "./project.mjs";

const vector = (nodes, sites, bytes, conservative = sites) => ({
  nodes,
  sites,
  bytes,
  conservative,
});
const sum = (...args) =>
  Object.fromEntries(
    Object.keys(args[0]).map((k) => [k, args.reduce((a, b) => a + b[k], 0)])
  );
const diff = (a, b) =>
  Object.fromEntries(Object.keys(a).map((k) => [k, a[k] - b[k]]));
function specs(files) {
  return sum(
    ...Object.entries(files).map(([k, t]) => {
      const m = measure(k, t);
      // The wire marker replaces a suffix of cases. Leave the original
      // validation guard in this count. The generated suffix has its own call.
      const tree = JSON.parse(
        t.replace('"$signOfFalseWire"', '["else",false]')
      );
      const sites = tree.functions.reduce((n, f) => n + lion(f.body).total, 0);
      return vector(m.nodes, sites, m.bytes);
    })
  );
}

function local(files, base) {
  const filter = (ts) =>
    Object.fromEntries(
      Object.entries(files).filter(([k]) => k.endsWith(".ts") === ts)
    );
  return sum(specs(filter(false)), charge(filter(true), base));
}
const driver = (files, base) =>
  charge(
    Object.fromEntries(
      Object.entries(files).filter(([k]) => k.endsWith(".mjs"))
    ),
    base
  );
export function tools(names) {
  const files = Object.fromEntries(
    names.map((f) => [f, readFileSync(join(import.meta.dirname, f), "utf8")])
  );
  const t = typescript(files);
  return vector(t.raw.nodes, t.total, t.raw.bytes);
}
export function price(base, pack, files) {
  const prior = cost(base);
  const before = local(pack.previous, base),
    changed = local(pack.input, base);
  const compiler = diff(driver(files, base), driver(base.all, base));
  const calls = Object.keys(pack.slots).length;
  const names = Object.keys(api).length;
  const symbols = members.length;
  invariant.equal(
    Object.values(pack.input)
      .join("\n")
      .match(/\$signOf/g).length,
    calls
  );
  // Charge each slot twice, each external operation, each relation and
  // all emitted selections again in the pessimistic estimate.
  const definitions = calls * 2 + symbols + names;
  const saved = diff(before, changed);
  const extra = vector(0, definitions, 0, definitions + saved.conservative);
  const delta = sum(compiler, extra, diff(changed, before));
  const after = sum(prior.after, delta);
  invariant.deepEqual(
    sum(after, before),
    sum(prior.after, compiler, extra, changed)
  );
  const migration = sum(
    vector(prior.migration.nodes, prior.migration.sites, prior.migration.bytes),
    tools(["migrate.mjs"])
  );
  return {
    prior,
    before,
    changed,
    saved,
    compiler,
    calls,
    names,
    symbols,
    definitions,
    delta,
    after,
    migration,
  };
}
