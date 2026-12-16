// Compare full indexed searches with the same transition structure, outside
// the proof checks. Alternate first runner. Only the hashes are reproducible.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { check } from "../cycle/native.mjs";
import { ordered } from "./progress.mjs";

function chain(length) {
  const states = Array.from({ length }, (_, i) => i);
  return {
    states,
    initial: [0],
    pIndices: [0],
    qIndices: [length - 1],
    edges: states.slice(1).map((i) => ({ from: i - 1, to: i, action: "work" })),
  };
}
export function workloads() {
  const samples = [];
  for (const n of [64, 512, 4096]) {
    for (const scenario of ["chain", "ring", "fair"]) {
      const s = chain(n);
      if (scenario === "ring") {
        s.edges.push({ from: n - 2, to: 0, action: "reset" });
      }
      const o = {
        stuttering: scenario === "fair",
        wf: scenario === "fair" ? ["work"] : [],
        sf: [],
      };
      samples.push({ n, scenario, s, o });
    }
  }
  return samples;
}
function bench({ n, scenario, s, o }) {
  const ref = JSON.stringify(check(s, o));
  invariant.equal(JSON.stringify(ordered(s, o)), ref);
  const iters = Math.ceil(4096 / n);
  const results = { old: [], next: [] };
  let blackhole = 0;
  function run(fn, acc) {
    const start = performance.now();
    for (let i = 0; i < iters; i++) {
      blackhole += fn(s, o).checkedStates;
    }
    acc.push((performance.now() - start) / iters);
  }
  for (let j = 0; j < 14; j++) {
    if (j % 2) {
      run(check, results.old);
    }
    run(ordered, results.next);
    if (!(j % 2)) {
      run(check, results.old);
    }
  }
  invariant.equal(blackhole, 28 * iters * n);
  function summary(xs) {
    const values = xs.slice(3).sort((a, b) => a - b);
    return [values[0], values[5], values.at(-1)].map((x) =>
      Number(x.toFixed(4))
    );
  }
  return {
    n,
    scenario,
    iters,
    old: summary(results.old),
    next: summary(results.next),
    digest: createHash("sha256").update(ref).digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(workloads().map(bench)));
}
