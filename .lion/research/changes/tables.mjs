import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { instructions } from "./decisions.mjs";
import { negative } from "./negative.mjs";
import { trace } from "./reads.mjs";
import { search, verify } from "./solve.mjs";

const bits = (n, mask) =>
  Array.from({ length: n }, (_, i) => i).filter((i) => (1 << i) & mask);
function diagram(f, order, base = 0) {
  if (order.length === 0) {
    return f(base);
  }
  const [i, ...tail] = order;
  return [i, diagram(f, tail, base + (1 << i)), diagram(f, tail, base)];
}
// Different oracle from the support algorithm. Read the target's truth
// table directly after every subset. No tree traversal or explanation.
function minimum(f, base) {
  const successful = [];
  for (let mask = 0; mask < 8; mask++) {
    if ((mask & base) === mask && !f(base ^ mask)) {
      successful.push(bits(3, mask));
    }
  }
  const best = successful.reduce(
    (m, x) => Math.min(m, x.length),
    Number.POSITIVE_INFINITY
  );
  return successful.filter((x) => x.length === best).sort();
}
export function tables(register = () => {}) {
  const hash = createHash("sha256");
  let cases = 0,
    visits = 0,
    changed = 0,
    checked = 0,
    impossible = 0,
    max = 0;
  const orders = [
    [2, 0, 1],
    [1, 0, 2],
  ];
  for (let table = 0; table < 256; table++) {
    const yes = (i) => Boolean(table & (1 << i));
    for (let base = 0; base < 8; base++) {
      const initial = [0, 1, 2].map((i) => Boolean(base & (1 << i)));
      const expected = minimum(yes, base);
      cases++;
      if (!expected.length) {
        impossible++;
      }
      const roots = [];
      for (const [i, order] of orders.entries()) {
        const program = diagram(yes, order);
        const p = { program, initial };
        const orig = trace(program, initial);
        invariant.equal(orig.value, yes(base));
        const changes = orig.reads.filter((x) => x[1]).map((x) => x[0]);
        for (let mask = 0; mask < 8; mask++) {
          const result = trace(program, initial, (j) => !(mask & (1 << j)));
          invariant.equal(result.value, yes(base & ~mask));
          const hit = changes.some((j) => mask & (1 << j));
          if (hit) {
            invariant.notDeepEqual(result.reads, orig.reads);
          } else {
            invariant.deepEqual(result, orig);
          }
          checked++;
        }
        const receipt = search(p);
        invariant.ok(verify(p, receipt));
        invariant.deepEqual(receipt.cuts, expected);
        roots.push(receipt);
        hash.update(JSON.stringify(receipt));
        visits += receipt.visits;
        max = Math.max(max, receipt.visits);
        if (i === 0) {
          register(p, receipt);
        }
      }
      if (JSON.stringify(roots[0].tree) !== JSON.stringify(roots[1].tree)) {
        changed++;
      }
    }
  }
  return {
    cases,
    checked,
    visits,
    max,
    changed,
    impossible,
    digest: hash.digest("hex"),
  };
}
export function examples(register = () => {}) {
  const { negative: miss, ...samples } = negative();
  invariant.ok(miss);
  const evidence = {};
  for (const [name, sample] of Object.entries(samples)) {
    const target = sample.program.at(-1).before.truth;
    const { facts, program } = instructions(
      sample.program.slice(0, -2),
      target
    );
    const problem = { program, initial: facts.map(() => true) };
    const receipt = search(problem);
    invariant.ok(verify(problem, receipt));
    const cuts = receipt.cuts.map((c) => c.map((i) => facts[i]));
    invariant.deepEqual(cuts, sample.singletonCuts);
    register(problem, receipt);
    const log = sample.edits.map((edit) => {
      const result = trace(
        program,
        problem.initial,
        (i) =>
          !edit.removed.some(
            (a) => JSON.stringify(a) === JSON.stringify(facts[i])
          )
      );
      invariant.equal(result.value, edit.truth);
      return result;
    });
    evidence[name] = { facts, program, cuts, missed: sample.missed, log };
  }
  return evidence;
}
export function extraRead(register = () => {}) {
  const goals = [true, [0, true, true], [0, [0, true, false], false]];
  const uses = goals.map((program) => {
    const p = { program, initial: [true] };
    const r = search(p);
    invariant.ok(verify(p, r));
    register(p, r);
    return {
      cuts: r.cuts,
      visits: r.visits,
      reads: trace(program, p.initial).reads,
    };
  });
  invariant.deepEqual(
    uses.map((r) => r.cuts),
    [[], [], [[0]]]
  );
  invariant.deepEqual(
    uses.map((r) => r.visits),
    [1, 2, 2]
  );
  return uses;
}
