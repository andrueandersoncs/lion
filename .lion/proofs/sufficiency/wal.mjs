// One row per reachable (fault, committed, pending) at the example's depth.
// nextCommitted lists enqueue, flush and crash_skip in that order, with null
// for disabled actions. allStepsLegal allows stuttering and the source abstract
// step on every outgoing edge. It is true at terminals and makes no progress claim.
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evalLionSync } from "@lionlang/core";

export const path = "packages/examples/consensus-liveness-refinement.json";

function definition(forms, name) {
  const found = forms.filter((f) => f[0] === "define" && f[1] === name);
  strictEqual(found.length, 1);
  return found[0];
}

// Independent count model. Admission increments the total, flushing transfers
// one pending entry, and the optional crash loses the buffer and skips a count.
function expected({ c, pending }, fault) {
  return [
    c + pending < 3 ? { c, pending: pending + 1 } : null,
    pending > 0 ? { c: c + 1, pending: pending - 1 } : null,
    fault && c < 3 ? { c: c + 2, pending: 0 } : null,
  ];
}

function reachable(setup, spec, fault) {
  const evaluate = (expr) => evalLionSync(["begin", ...setup, expr]);
  const { actions, init, step } = spec.concrete;
  const labels = evaluate(actions);
  deepStrictEqual(
    labels,
    fault ? ["enqueue", "flush", "crash_skip"] : ["enqueue", "flush"]
  );
  const queue = evaluate(init);
  deepStrictEqual(queue, [{ c: 0, pending: 0 }]);
  const seen = new Set();
  const rows = [];
  let edges = 0;
  for (const state of queue) {
    const { c, pending } = state;
    const id = `wal:${Number(fault)}:${c}:${pending}`;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const successors = evaluate([
      "array/map",
      actions,
      ["lambda", ["act"], [step, state, "act"]],
    ]);
    if (!fault) {
      successors.push(null);
    }
    deepStrictEqual(successors, expected(state, fault));
    const nextCommitted = [];
    const from = evalLionSync([spec.map, state]);
    strictEqual(from, c);
    let allStepsLegal = true;
    for (const next of successors) {
      if (next === null) {
        nextCommitted.push(null);
        continue;
      }
      queue.push(next);
      edges++;
      const to = evalLionSync([spec.map, next]);
      strictEqual(to, next.c);
      nextCommitted.push(to);
      const legal = from === to || evalLionSync([spec.abstract.step, from, to]);
      strictEqual(legal, to - from <= 1 && to >= from);
      allStepsLegal &&= legal;
    }
    strictEqual(allStepsLegal, !fault || c >= 3);
    rows.push({
      id,
      features: [c, pending, fault, Math.floor(c / 2), c + pending],
      answers: [nextCommitted, allStepsLegal],
    });
  }
  deepStrictEqual([rows.length, edges], fault ? [11, 21] : [10, 12]);
  return rows;
}

export async function load() {
  const source = JSON.parse(await readFile(path, "utf8"));
  const view = definition(source, "view")[2][2];
  const spec = definition(view, "ref_res")[2][1];
  const facts = source.find((f) => f[0] === "fact");
  const depth = facts.slice(1).find((f) => f[1] === "wal_depth")[2];
  strictEqual(depth, 3);
  const rows = [false, true].flatMap((fault) =>
    reachable(
      [
        definition(source, "make_wal_step"),
        ["define", "wal_depth", depth],
        ["define", "wal_fault", fault],
      ],
      spec,
      fault
    )
  );
  return {
    name: "wal",
    fields: ["committed", "pending", "fault", "pairs", "total"],
    targets: ["nextCommitted", "allStepsLegal"],
    rows,
  };
}
