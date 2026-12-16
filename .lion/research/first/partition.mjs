import invariant from "node:assert/strict";
import { first } from "./first.mjs";

// The answer is the earliest matching occurrence, including equal predicates.
export function run(masks, initial, ambient, prune) {
  const output = [];
  const trace = [];
  first(
    {
      and: (x, y) => x & y,
      not: (x) => ~x,
      restrict: (x) => (prune ? x & ambient : x),
      read: ([i, x], remaining) => {
        trace.push({ i, remaining });
        if (x instanceof Error) {
          throw x;
        }
        return x;
      },
      emit: (guard) => output.push({ guard, index: trace.at(-1).i }),
      done: (remaining) => remaining === 0,
      finish: (guard) => output.push({ guard, index: -1 }),
    },
    masks.map((m, i) => [i, m]),
    initial
  );
  return { output, trace };
}
export function check(masks, initial, ambient, prune) {
  const { output, trace } = run(masks, initial, ambient, prune);
  for (let k = 0; k < 31; k++) {
    const bit = 1 << k;
    if (!(bit & ambient)) {
      continue;
    }
    const expected = bit & initial ? [masks.findIndex((x) => x & bit)] : [];
    invariant.deepEqual(
      output.filter((x) => x.guard & bit).map((x) => x.index),
      expected
    );
  }
  for (const { i, remaining } of trace) {
    let possible = initial;
    for (let j = 0; j < i; j++) {
      possible &= ~masks[j];
    }
    invariant.equal(remaining, prune && i ? possible & ambient : possible);
  }
  return trace.length;
}
export function partitionChecks() {
  let count = 0,
    reads = 0;
  const masks = Array.from({ length: 8 }, (_, i) => i);
  for (const a of masks) {
    for (const b of masks) {
      for (const c of masks) {
        for (const init of masks) {
          for (const ambient of masks) {
            for (const prune of [false, true]) {
              reads += check([a, b, c], init, ambient, prune);
              count++;
            }
          }
        }
      }
    }
  }
  const bad = new Error("suffix");
  invariant.throws(
    () => run([1, bad], 3, 1, false),
    (x) => x === bad
  );
  invariant.equal(run([1, bad], 3, 1, true).trace.length, 1);
  const common = run([1, 1], 3, 3, true);
  invariant.deepEqual(
    common.output.map((x) => x.guard),
    [1, 0, 2]
  );
  return { count, reads, common };
}
