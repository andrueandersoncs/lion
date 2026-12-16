import invariant from "node:assert/strict";
import { examples, identifies } from "./examples.mjs";

// The oracle uses pairs directly, without grouping or choosing a
// first representative. A new name can only be the next unused number.
export function* partitions(n, names = [], size = 0) {
  if (n === 0) {
    yield names;
    return;
  }
  for (let i = 0; i <= size; i++) {
    yield* partitions(n - 1, [...names, i], Math.max(i + 1, size));
  }
}
export const legal = (names, row) =>
  names.every((a, i) => names.every((b, j) => a !== b || row[i] === row[j]));
export const assignments = (n) =>
  Array.from({ length: 2 ** n }, (_, x) =>
    Array.from({ length: n }, (_, i) => Boolean(x & (1 << i)))
  );
export const only = (options, tests) =>
  options.filter((names) =>
    tests.every(({ row, accepted }) => legal(names, row) === accepted)
  );

// Exhaust every possible set of ground membership questions through
// width four. In particular we retain both orientations and constant
// assignments. The optimum here uses neither the formula nor its cuts.
function exact(options, rows) {
  const truth = options.map((names) =>
    rows.reduce((s, row, i) => s | (Number(legal(names, row)) << i), 0)
  );
  const minimum = options.map(() => Number.POSITIVE_INFINITY);
  let selections = 0;
  for (let mask = 0; mask < 2 ** rows.length; mask++) {
    const count = mask.toString(2).replaceAll("0", "").length;
    const frequencies = new Map();
    for (const profile of truth) {
      frequencies.set(
        profile & mask,
        (frequencies.get(profile & mask) ?? 0) + 1
      );
    }
    for (let i = 0; i < options.length; i++) {
      if (frequencies.get(truth[i] & mask) === 1) {
        minimum[i] = Math.min(minimum[i], count);
      }
    }
    selections++;
  }
  return { selections, minimum };
}
export function audit() {
  const widths = [];
  let removed = 0,
    substitutions = 0,
    contradictions = 0;
  for (let n = 0; n <= 6; n++) {
    const options = [...partitions(n)],
      rows = assignments(n);
    invariant.equal(options.length, [1, 1, 2, 5, 15, 52, 203][n]);
    const opt = n < 5 ? exact(options, rows) : undefined;
    const totals = {
      arity: n,
      targets: options.length,
      subsets: opt?.selections ?? 0,
      positive: 0,
      negative: 0,
      max: 0,
    };
    for (const [i, names] of options.entries()) {
      const tests = examples(names);
      invariant.ok(identifies(names, tests));
      invariant.deepEqual(only(options, tests), [names]);
      if (opt) {
        invariant.equal(tests.length, opt.minimum[i]);
      }
      totals.max = Math.max(totals.max, tests.length);
      for (const [j, example] of tests.entries()) {
        totals[example.accepted ? "positive" : "negative"]++;
        const less = tests.toSpliced(j, 1);
        const rivals = only(options, less);
        invariant.ok(rivals.length >= 2);
        invariant.equal(identifies(names, less), false);
        removed++;
        // An equal-size file with an authentic duplicate or a vacuous
        // true example cannot substitute for the missing constraint.
        const fake = [...less, less[0] ?? { row: rows[0], accepted: true }];
        invariant.equal(identifies(names, fake), false);
        substitutions++;
        const inconsistent = [
          ...tests,
          { row: example.row, accepted: !example.accepted },
        ];
        invariant.equal(identifies(names, inconsistent), false);
        contradictions++;
      }
    }
    widths.push(totals);
  }
  const totals = (key) => widths.reduce((v, r) => v + r[key], 0);
  return {
    widths,
    targets: totals("targets"),
    subsets: totals("subsets"),
    positive: totals("positive"),
    negative: totals("negative"),
    removed,
    substitutions,
    contradictions,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
