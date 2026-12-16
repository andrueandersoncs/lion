import invariant from "node:assert/strict";
import { execute, modes, pairs, ready, schedule } from "./modes.mjs";

export function compare({ rows, forms, pairs: expected }) {
  invariant.deepEqual(
    forms,
    modes.map((x) => x[0])
  );
  const results = {},
    deletions = [];
  for (const rule of modes) {
    const name = rule[0];
    invariant.deepEqual(pairs(rule), expected[name]);
    const entries = rows.filter((row) => row.form === name);
    const coverage = new Set(
      entries.map((x) => JSON.stringify([...x.known, ...x.free, x.allow]))
    );
    invariant.equal(coverage.size, name === "schema/fits?" ? 32 : 16);
    invariant.equal(coverage.size, entries.length);
    const inspectRow = (row, f) => {
      const trace = [];
      const result = f({
        known: (i) => {
          trace.push(`known${i}`);
          return row.known[i];
        },
        free: (i, p) => {
          trace.push(`free${i}${p ? ":pattern" : ""}`);
          return row.free[i];
        },
        allow: row.allow,
      });
      return { result, trace };
    };
    const plan = schedule(rule);
    const output = { total: entries.length, ok: 0, different: 0 };
    for (const row of entries) {
      const a = inspectRow(row, (env) => ready(rule, env));
      const b = inspectRow(row, (env) => execute(plan, env));
      invariant.equal(a.result, row.ready);
      invariant.equal(b.result, row.ready);
      invariant.deepEqual(b.trace, row.trace);
      if (row.ready) {
        output.ok++;
      }
      if (JSON.stringify(a.trace) !== JSON.stringify(b.trace)) {
        output.different++;
        output.first ??= { row, direct: a.trace };
      }
    }
    results[name] = output;
    for (const [target] of pairs(rule)) {
      const changed = rule.slice();
      changed[target + 1] = null;
      const witness = entries.find(
        (x) => inspectRow(x, (env) => ready(changed, env)).result !== x.ready
      );
      invariant.ok(witness);
      deletions.push({ name, target, witness });
    }
  }
  return { results, deletions };
}
if (import.meta.main) {
  const { oracle } = await import("./oracle.mjs");
  console.log(JSON.stringify(compare(await oracle())));
}
