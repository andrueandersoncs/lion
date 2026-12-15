// Descriptive in-process measurements. Re-run directly for fresh samples.
// The replay checks arithmetic and representation sizes without demanding
// the same elapsed times from a different run.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { Buffer } from "node:buffer";
import { bisim } from "./bisim.mjs";
import { path, quotient, refine, visible } from "./compare.mjs";
import { machines, native } from "./machines.mjs";

const methods = ["native", "table", "reduced"];
const rounds = 6;
const repeats = { native: 1, table: 128, reduced: 128 };
const length = 24;
const median = (xs) => {
  const sorted = xs.slice().sort((a, b) => a - b);
  return (sorted[2] + sorted[3]) / 2;
};
const bytes = (m) => Buffer.byteLength(JSON.stringify(m));
const rows = (m) =>
  m.states.map((s) => [s.view, s.edges.map((e) => [e.out, e.to])]);
function size(m, q) {
  const prefix = [m.actions, m.states.map((s) => s.id)];
  return {
    name: m.name,
    full: m.states.length,
    small: q.reduced.states.length,
    entries: m.states.length * m.actions.length,
    reducedEntries: q.reduced.states.length * m.actions.length,
    bytes: bytes([...prefix, rows(m)]),
    reducedBytes: bytes([...prefix, rows(q.reduced), q.map]),
  };
}
function inputs(m) {
  // Three fixed starting points. A sweep of labels followed by
  // deterministic pseudo-random choices to mix refusals and updates.
  return [0, Math.floor(m.states.length / 2), m.states.length - 1].map((i) => {
    let state = i + 257;
    const word = Array.from({ length }, (_, j) => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return m.actions[j < m.actions.length ? j : state % m.actions.length];
    });
    return { i, word };
  });
}
const now = () => performance.now();
const ms = (t) => Number((now() - t).toFixed(6));
function run(m, round) {
  const t = now();
  const reps = bisim(m);
  const datalog = ms(t);
  const s = now();
  const compact = refine(m).reps;
  const partition = ms(s);
  equal(reps, compact);
  const start = now();
  const q = quotient(m, reps);
  const packing = ms(start);
  const queries = inputs(m);
  const jobs = {
    native: ({ i, word }) => visible(native(m.name, m.states[i].id, word)),
    table: ({ i, word }) => visible(path(m, i, word)),
    reduced: ({ i, word }) => visible(path(q.reduced, q.map[i], word)),
  };
  const reference = queries.map(jobs.table);
  const result = { name: m.name, round, datalog, partition, packing };
  for (let k = 0; k < 3; k++) {
    const key = methods[(k + round) % 3];
    const st = now();
    let answer;
    for (let r = 0; r < repeats[key]; r++) {
      answer = queries.map(jobs[key]);
    }
    result[key] = ms(st) / repeats[key];
    equal(answer, reference);
  }
  return { ...result, matched: true };
}
export function aggregate(samples, all) {
  const result = all.map((m) => {
    const selected = samples.filter((row) => row.name === m.name);
    equal(
      selected.map((r) => r.round),
      [0, 1, 2, 3, 4, 5]
    );
    const medians = {};
    for (const key of ["datalog", "partition", "packing", ...methods]) {
      ok(selected.every((r) => Number.isFinite(r[key]) && r[key] >= 0));
      medians[key] = median(selected.map((row) => row[key]));
    }
    const q = quotient(m, refine(m).reps);
    return { ...size(m, q), medians };
  });
  equal(samples.length, rounds * all.length);
  return {
    cost: {
      allOutputsMatch: samples.every((r) => r.matched === true),
      quotientSometimesSmaller: result.some((r) => r.reducedBytes < r.bytes),
      mappingCanCostMore: result.some((r) => r.reducedBytes > r.bytes),
      quotientAlwaysFasterThanTable: result.every(
        (r) => r.medians.reduced < r.medians.table
      ),
      tableFasterThanLive: result.every(
        (r) => r.medians.table < r.medians.native
      ),
    },
    rounds,
    traces: 3,
    length,
    repeats,
    result,
  };
}
if (import.meta.main) {
  const all = machines();
  for (const m of all) {
    run(m, 0);
  }
  const samples = [];
  for (let r = 0; r < rounds; r++) {
    const start = now();
    const fresh = machines();
    const build = ms(start);
    equal(fresh, all);
    for (const m of fresh) {
      samples.push({ ...run(m, r), buildAll: build });
    }
  }
  for (const row of [
    aggregate(samples, all),
    { bun: Bun.version, platform: process.platform, cpu: process.arch },
    ...samples,
  ]) {
    console.log(JSON.stringify(row));
  }
}
