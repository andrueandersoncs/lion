import invariant from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inventory } from "../implicit/inventory.mjs";
import { emit, system } from "../implicit/system.mjs";
import { census as baseline, typescript } from "../match/census.mjs";
import { sum } from "../parity/cost.mjs";
import { census, typescript as operands } from "./census.mjs";
import { all } from "./run.mjs";

const files = (names) =>
  Object.fromEntries(
    names.map((n) => [n, readFileSync(join(import.meta.dirname, n), "utf8")])
  );
function source() {
  const { programs, counts, rows } = all();
  const { specs, other } = inventory();
  const data = {
    programs,
    shared: { ...specs, ...other },
    compilerRoot: import.meta.dirname,
    modules: ["generate.mjs", "language.mjs"],
  };
  return { data, counts, rows };
}
export function build() {
  const { data, counts, rows } = source();
  const before = census(),
    ref = baseline(),
    after = typescript(data.programs),
    next = operands(data.programs);
  const compiler = files(data.modules),
    tool = typescript(compiler),
    toolArgs = operands(compiler).args;
  const migration = files(["migrate.mjs", "run.mjs"]),
    once = typescript(migration);
  const raw = sum(after.raw, tool.raw, ref.specRaw, ref.other);
  invariant.equal(before.controls, ref.implementation.total);
  invariant.equal(after.total, ref.ts.total);
  invariant.equal(before.ts.args - next.args, counts.removed);
  invariant.equal(before.ts.forwarded - next.forwarded, counts.removed);
  invariant.equal(before.ts.calls, next.calls);
  invariant.equal(before.ts.news, next.news);
  invariant.equal(ref.raw.nodes - raw.nodes, counts.removed - tool.raw.nodes);
  invariant.equal(
    counts.offers,
    counts.conflicts + counts.layout + counts.calls
  );
  const total = before.total - counts.removed + tool.total + toolArgs;
  const cost = {
    before: ref.raw,
    raw,
    modules: Object.values(rows).filter((x) => x.calls > 0).length,
    counts,
    compiler: { ...tool.raw, sites: tool.total, args: toolArgs },
    total,
    chargePerCall: total + counts.calls,
    includingMigration: sum(raw, once.raw),
    oneTime: total + once.total + operands(migration).args,
  };
  return { before, cost, built: system(data) };
}
if (import.meta.main && process.argv[2] === "emit") {
  const dir = resolve(process.argv[3]);
  mkdirSync(dir);
  console.log(JSON.stringify(emit(dir, source().data)));
}
