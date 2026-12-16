import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { typescript } from "../match/census.mjs";
import { answer, interpret, replay } from "./language.mjs";
import { optimal, scalar } from "./oracle.mjs";

const bytes = (x) => Buffer.byteLength(JSON.stringify(x));
const model = (k) => ({
  atoms: k + 1,
  inputs: Array.from({ length: k }, (_, i) => i),
  rules: Array.from({ length: k }, (_, i) => [k, i]),
});
function workload(k) {
  const p = model(k);
  const q = { worlds: [0], atom: k, sign: 1 };
  const result = answer(p, q);
  invariant.ok(replay(p, q, result));
  invariant.deepEqual(result.edits, optimal(p, q.worlds, k, 1));
  const v = interpret(p);
  for (let i = 0; i < 2 ** k; i++) {
    invariant.equal(v.truth(i, k), scalar(p, i)[k]);
  }
  const terms = result.evidence.trace.flat(2);
  return {
    inputs: k,
    worlds: 2 ** k,
    atoms: p.atoms,
    rules: p.rules.length,
    outer: result.evidence.trace.length,
    activations: terms.reduce((s, x) => s + x.length, 0),
    evidence: bytes(result.evidence),
    request: bytes(q),
    program: bytes(p),
    edits: result.edits.length,
  };
}

export function size(files) {
  const counts = typescript(
    Object.fromEntries(
      files.map((n) => [n, readFileSync(join(import.meta.dirname, n), "utf8")])
    )
  );
  return { ...counts.raw, sites: counts.total };
}

export function costs() {
  return {
    interpreter: size(["language.mjs"]),
    adapter: size(["ground.mjs"]),
    oracle: size(["oracle.mjs"]),
    scale: [1, 2, 4, 8, 10, 12].map(workload),
  };
}
function median(fn) {
  let value;
  const run = () => {
    const start = performance.now();
    value = fn();
    return performance.now() - start;
  };
  run();
  const samples = Array.from({ length: 7 }, run).sort((a, b) => a - b);
  return { ms: samples[3], bytes: bytes(value) };
}
if (import.meta.main) {
  const timing = [];
  for (const k of [1, 2, 4, 8, 10, 12]) {
    const p = model(k),
      q = { worlds: [0], atom: k, sign: 1 };
    const result = answer(p, q);
    const simultaneous = median(() => answer(p, q));
    const check = median(() => replay(p, q, result));
    const scalarOnly = median(() => optimal(p, q.worlds, k, 1));
    const read = interpret(p);
    const cached = median(() => read.changes(q.worlds, k, 1));
    timing.push({
      inputs: k,
      worlds: 2 ** k,
      simultaneous,
      check,
      scalarOnly,
      cached,
    });
  }
  console.log(
    JSON.stringify({ cpu: process.arch, bun: process.versions.bun, timing })
  );
}
