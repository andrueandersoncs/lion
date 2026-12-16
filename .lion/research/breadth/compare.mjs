import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import bids from "./bids.json";
import { groups } from "./groups.mjs";
// Oracle uses a stable sort of the complete group per output.
export function ordered(question, ids) {
  const [, [, ...calls], [, ...vars]] = question.rule;
  if (!ids.length) {
    return null;
  }
  const val = (i, v) => question.rows[i][vars.indexOf(v)];
  return calls.map(([op, term]) => {
    const [, key, payload] = Array.isArray(term) ? term : [null, term, term];
    const dir = op.endsWith("ax") ? -1 : 1;
    const sorted = ids.toSorted(
      (i, j) =>
        dir * (val(i, key) - val(j, key)) || val(i, payload) - val(j, payload)
    );
    return val(sorted[0], payload);
  });
}
export function independent(k) {
  const vars = Array.from({ length: k }, (_, i) => `?a${i}`);
  return {
    rows: vars.map((v) => vars.map((w) => Number(v === w))),
    rule: [
      "rule",
      ["winners", ...vars.map((v) => ["aggregate/max", v])],
      ["offer", ...vars],
    ],
  };
}
function verify(run, source) {
  const q = groups(run, source),
    proof = q.prove();
  invariant.equal(q.check(proof), true);
  const outputs = new Set(),
    observed = new Set(),
    cases = new Set();
  for (const { ids, answer } of proof.instances) {
    invariant.deepEqual(answer, ordered(source, ids));
    outputs.add(JSON.stringify(answer));
    cases.add(JSON.stringify(ids));
  }
  let full = 0,
    hits = 0;
  for (let mask = 1; mask < 2 ** source.rows.length; mask++) {
    const ids = source.rows.map((_, i) => i).filter((i) => mask & (1 << i));
    const result = q.answer(ids);
    invariant.deepEqual(result, ordered(source, ids));
    const supports = proof.instances.filter(
      (s) => same(s.answer, result) && s.ids.every((i) => ids.includes(i))
    );
    invariant.ok(supports.length > 0);
    if (ids.length <= proof.width) {
      invariant.ok(cases.has(JSON.stringify(ids)));
      hits++;
    }
    observed.add(JSON.stringify(result));
    full++;
  }
  invariant.deepEqual(outputs, observed);
  invariant.equal(hits, proof.instances.length);
  for (const edit of [
    (p) => p.instances.pop(),
    (p) => p.instances[0].answer[0]++,
    (p) => p.rows[0][0]++,
    (p) => (p.rule[1][1][0] = "aggregate/count"),
    (p) => p.width++,
    (p) => p.instances[0].ids[0]++,
    (p) => p.instances.push(p.instances[0]),
  ]) {
    const wrong = structuredClone(proof);
    edit(wrong);
    invariant.equal(q.check(wrong), false);
  }
  invariant.equal(q.check(proof), true);
  const actual = q.answer(source.rows.map((_, i) => i));
  const width = Math.min(
    ...proof.instances
      .filter((x) => same(x.answer, actual))
      .map((x) => x.ids.length)
  );
  return {
    full,
    hits,
    values: outputs.size,
    width,
    actual,
    k: proof.width,
    rejected: 7,
  };
}
export function compare(run) {
  const cases = [bids, ...[1, 2, 3, 4, 5, 6].map(independent)];
  const repeated = independent(1);
  repeated.rows = [[1], [2], [3], [4], [5], [6], [7], [8]];
  repeated.rule[1].push(["aggregate/max", "?a0"]);
  const bounds = structuredClone(repeated);
  bounds.rule[1][2][0] = "aggregate/min";
  const results = cases.map((q) => verify(run, q));
  const outside = structuredClone(bounds);
  outside.rule[1][2][0] = "aggregate/count";
  invariant.throws(() => groups(run, outside), /Outside/);
  const joint = verify(run, bounds),
    shared = verify(run, repeated);
  invariant.equal(joint.width, 2);
  invariant.equal(shared.k, 1);
  invariant.equal(shared.width, 1);
  const all = [...results, shared, joint];
  const sum = (name) => all.reduce((s, x) => s + x[name], 0);
  return {
    example: results[0],
    joint,
    shared,
    sharp: results.slice(1).map((x) => x.width),
    full: sum("full"),
    calls: sum("hits"),
    rejected: sum("rejected"),
  };
}
if (import.meta.main) {
  const { evalLionSync } = await import("@lionlang/core");
  console.log(JSON.stringify(compare(evalLionSync)));
}
