import invariant from "node:assert/strict";
import {
  lookup,
  open,
  pair,
  pathSource,
  reachable,
  source,
  unique,
} from "./examples.mjs";
import { bind, evaluate, give, replay } from "./trace.mjs";

// Independent of the tree evaluator. Enumerate triples, then check the
// signed multiset of witnesses before projecting to distinct endpoints.
export const matrix = (n, m) =>
  Array.from({ length: n * n }, (_, i) => [Math.floor(i / n), i % n]).filter(
    (_, i) => m & (1 << i)
  );
const key = JSON.stringify;
const witness = ({ path, answer }) =>
  key([path.map(({ question, reply }) => [question, reply]), answer]);
const sorted = (xs) =>
  xs.map(({ owner, proof }) => key([owner, witness(proof)])).sort();
function oracle({ edge, bar }, negative) {
  const list = [];
  for (const [x, y] of edge) {
    for (const [b, z] of edge) {
      if (y !== b || (negative && bar.some(([p, q]) => x === p && z === q))) {
        continue;
      }
      const path = [
        { question: ["edge", [], false], reply: [x, y] },
        { question: ["edge", [y], false], reply: [b, z] },
      ];
      if (negative) {
        path.push({ question: ["bar", [x, z], true], reply: [] });
      }
      list.push({ answer: [x, z], path });
    }
  }
  return list;
}
function affected(proofs, other) {
  const changes = [];
  for (const proof of proofs) {
    const changed = proof.path.flatMap(
      ({ question: [name, args, neg], reply }, i) => {
        const present = other[name].some(
          (row) => key(row) === key(neg ? args : reply)
        );
        return present === neg ? [i] : [];
      }
    );
    if (changed.length) {
      changes.push({ proof, changed });
    }
  }
  return changes;
}
export function compare(previous, current, negative, checkReplays = false) {
  const term = negative ? open : pair;
  const old = evaluate(term, source(previous));
  const run = evaluate(term, source(current), old);
  const before = oracle(previous, negative),
    after = oracle(current, negative);
  invariant.deepEqual(old.proofs, before);
  invariant.deepEqual(run.proofs, after);
  const out = affected(before, current),
    input = affected(after, previous);
  const tally = out.concat(input);
  for (const [got, want] of [
    [run.lost, out],
    [run.gained, input],
  ]) {
    invariant.deepEqual(
      sorted(got),
      sorted(want.map(({ changed, proof }) => ({ owner: changed[0], proof })))
    );
  }
  if (checkReplays) {
    for (const proof of old.proofs) {
      invariant.equal(
        replay(term, source(current), proof),
        after.some((p) => witness(p) === witness(proof))
      );
    }
    for (const proof of run.proofs) {
      invariant.ok(replay(term, source(current), proof));
      invariant.ok(!replay(term, source(current), { ...proof, answer: [99] }));
      invariant.ok(
        !replay(term, source(current), { ...proof, path: proof.path.slice(1) })
      );
    }
  }
  return {
    witness: tally.length,
    overlap: tally.filter((w) => w.changed.length > 1).length,
    negative: tally.filter((w) => w.changed[0] === 2).length,
    reads: run.requested,
    resumed: run.resumed,
  };
}

// Independent fixed point, no simple-path search.
export function closure({ edge, ground }) {
  const reached = new Set(ground.flat());
  let size;
  do {
    size = reached.size;
    for (const [x, y] of edge) {
      if (reached.has(x)) {
        reached.add(y);
      }
    }
  } while (reached.size !== size);
  return [...reached].sort((a, b) => a - b);
}
export function cycle(before, after) {
  const old = evaluate(reachable, pathSource(before));
  const run = evaluate(reachable, pathSource(after), old);
  for (const [world, tree] of [
    [before, old],
    [after, run],
  ]) {
    invariant.deepEqual(
      unique(tree.proofs)
        .flat()
        .sort((a, b) => a - b),
      closure(world)
    );
    for (const proof of tree.proofs) {
      invariant.ok(replay(reachable, pathSource(world), proof));
    }
  }
  return run;
}
export function exhaustive() {
  const total = {
    pairs: 0,
    negativePairs: 0,
    cycles: 0,
    withdrawals: 0,
    witness: 0,
    overlap: 0,
    negative: 0,
    reads: 0,
    resumed: 0,
  };
  for (let a = 0; a < 16; a++) {
    for (let b = 0; b < 16; b++) {
      for (const neg of [false, true]) {
        for (let u = 0; u < (neg ? 16 : 1); u++) {
          for (let v = 0; v < (neg ? 16 : 1); v++) {
            const count = compare(
              { edge: matrix(2, a), bar: matrix(2, u) },
              { edge: matrix(2, b), bar: matrix(2, v) },
              neg,
              true
            );
            total[neg ? "negativePairs" : "pairs"]++;
            for (const metric of Object.keys(count)) {
              total[metric] += count[metric];
            }
          }
        }
      }
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          const grounds = (m) => [[0], [1]].filter(([x]) => m & (1 << x));
          const step = cycle(
            { edge: matrix(2, a), ground: grounds(i) },
            { edge: matrix(2, b), ground: grounds(j) }
          );
          if (a === b && i !== 0 && !j) {
            total.withdrawals++;
            invariant.ok(step.lost.length > 0 && step.proofs.length === 0);
          }
          total.cycles++;
        }
      }
    }
  }
  // New answers can be pure, constant and independent of every read.
  const one = give([1]);
  const seed = evaluate(one, source({}));
  invariant.equal(seed.gained.length, 1);
  invariant.equal(evaluate(one, source({}), seed).gained.length, 0);
  invariant.throws(() => evaluate(give([1]), source({}), seed), /program/);
  const old = evaluate(pair, source({ edge: matrix(2, 15) }));
  const next = evaluate(pair, source({ edge: matrix(2, 15).reverse() }), old);
  invariant.deepEqual(
    next.proofs,
    oracle({ edge: matrix(2, 15).reverse() }, false)
  );
  invariant.notDeepEqual(next.proofs, old.proofs);
  invariant.equal(next.resumed + next.lost.length + next.gained.length, 0);
  const diagonal = { edge: [[0, 0]] };
  const oneEdge = evaluate(pair, source(diagonal));
  const owners = affected(oneEdge.proofs, { edge: [] })[0].changed;
  invariant.deepEqual(owners, [0, 1]);
  invariant.equal(oneEdge.gained[0].owner, 0);
  invariant.ok(total.overlap && total.negative);
  return { total, owners, permutation: next.proofs.length };
}
if (import.meta.main) {
  console.log(JSON.stringify(exhaustive()));
}

// Use the same evaluator as the negative and grounding examples. Obtain no
// planner information. The production probe supplies only the input worlds.
export function signed(n, old, next) {
  const term =
    n === 2
      ? pair
      : bind(pair, ([x, z]) =>
          bind(lookup("edge", z), ([, w]) => give([x, w]))
        );
  const world = (ids) =>
    source({ edge: ids.map((row) => Array.from(row, Number)) });
  const run = evaluate(term, world(next), evaluate(term, world(old)));
  const emit = (sign, edits) =>
    edits.map(
      ({ owner, proof: { path } }) =>
        `${sign + path[0].reply[0] + path.map((step) => step.reply[1]).join("")}@${owner}`
    );
  return [...emit("-", run.lost), ...emit("+", run.gained)].sort();
}
