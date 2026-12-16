import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sum } from "../parity/cost.mjs";
import { inventory, measureGroups } from "./inventory.mjs";
import { compile, read } from "./language.mjs";

function processFiles(files) {
  const migrated = {},
    matrix = {},
    trace = createHash("sha256");
  let implicit = 0,
    groups = 0,
    edges = 0;
  for (const name of Object.keys(files).sort()) {
    const raw = files[name];
    try {
      const expected = [],
        actual = [];
      const source = read(raw, ({ guess, name: n, arity }) => {
        expected.push({ guess, name: n, arity });
      });
      const after = compile(source, ({ policy, guess, name: n, arity }) => {
        invariant.equal(policy === "$q", guess === n);
        actual.push({ guess, name: n, arity });
        const key = `${n} to ${guess}`;
        matrix[key] = (matrix[key] ?? 0) + 1;
        implicit += Number(guess === n);
        groups++;
        edges += arity - 1;
      });
      invariant.equal(after, raw);
      invariant.deepEqual(actual, expected);
      trace.update(JSON.stringify([name, source, actual]));
      migrated[name] = source;
    } catch (error) {
      console.error(name);
      throw error;
    }
  }
  const before = measureGroups(files),
    after = measureGroups(migrated);
  invariant.equal(before.edges, edges);
  invariant.equal(before.groups, groups);
  invariant.equal(after.edges, 0);
  invariant.equal(after.raw.branches, before.raw.branches - edges);
  const stats = {
    before,
    after,
    implicit,
    explicit: groups - implicit,
    matrix,
    digest: trace.digest("hex"),
  };
  return { stats, migrated };
}
export function analyze() {
  const files = inventory();
  const core = processFiles(files.core),
    tool = processFiles(files.tool);
  const fixed = measureGroups({ ...files.specs, ...files.other });
  const compiler = measureGroups(
    Object.fromEntries(
      ["language.mjs", "generate.mjs"].map((f) => [
        f,
        readFileSync(join(import.meta.dirname, f), "utf8"),
      ])
    )
  );
  const reference = sum(
    core.stats.before.raw,
    tool.stats.before.raw,
    fixed.raw
  );
  const cost = sum(
    core.stats.after.raw,
    tool.stats.after.raw,
    fixed.raw,
    compiler.raw
  );
  const override = core.stats.explicit + tool.stats.explicit;
  const implicit = core.stats.implicit + tool.stats.implicit;
  const policies = 3;
  const net = cost.branches + override + policies;
  const names = implicit + override;
  const normalized =
    reference.branches +
    names -
    core.stats.before.edges -
    tool.stats.before.edges;
  const counts = {
    override,
    implicit,
    net,
    charges: policies,
    groupCharge: net + implicit,
    normalized,
  };
  return {
    core: core.stats,
    tool: tool.stats,
    fixed,
    compiler,
    reference,
    cost,
    counts,
    programs: { ...core.migrated, ...tool.migrated },
    shared: { ...files.specs, ...files.other },
  };
}

if (import.meta.main) {
  const { programs, shared, ...report } = analyze();
  console.log(JSON.stringify(report));
}
