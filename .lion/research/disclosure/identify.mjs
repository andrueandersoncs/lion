import invariant from "node:assert/strict";
import { validated } from "../replies/language.mjs";

const bit = (i) => 1n << BigInt(i);
const subset = (a, b) => (a & b) === a;
export const members = (s, items) => items.filter((_, i) => s & bit(i));
function maximum(xs) {
  const distinct = [...new Set(xs)].filter((x) => x !== 0n);
  return distinct.filter((a) => !distinct.some((b) => b !== a && subset(a, b)));
}
const union = (xs) => xs.reduce((acc, x) => acc | x, 0n);

// A reference and a finite family of alternative rows. Each row is
// deterministic. Column values are interned actual responses. Reading
// a column costs one regardless of how many fields its response has.
export function misses(rows) {
  invariant.ok(
    rows.length > 0 && rows.every((row) => row.length === rows[0].length)
  );
  return rows[0].map((v, i) =>
    rows.reduce((x, row, k) => (row[i] === v ? x : x | bit(k)), 0n)
  );
}

// Independent oracle. Branch on the first surviving wrong row, try
// every test that separates it, keep the shortest. No subsumption.
export function minimum(columns) {
  const memo = new Map([[0n, []]]);
  function best(rest) {
    if (memo.has(rest)) {
      return memo.get(rest);
    }
    const first = rest & -rest;
    let winner;
    for (const [i, x] of columns.entries()) {
      if (!(x & first)) {
        continue;
      }
      const trial = [i, ...best(rest & ~x)];
      if (!winner || trial.length < winner.length) {
        winner = trial;
      }
    }
    invariant.ok(winner);
    memo.set(rest, winner);
    return winner;
  }
  const tests = best(union(columns));
  return { tests, subsets: memo.size };
}

// Check the target in a game where actions are ordinary public queries.
// Remove coarser tests and easier rivals for this binary objective only.
// Any omitted test's target mismatches are contained in a retained test.
// A rival with strictly more mismatches is covered by any test collection
// covering the harder one. Neither deletion preserves all tied programs.
export function reduce(columns, count) {
  const acts = maximum(columns);
  const moves = acts.map((x) => columns.indexOf(x));
  const differences = Array.from({ length: count }, (_, i) =>
    acts.reduce((s, col, j) => (col & bit(i) ? s | bit(j) : s), 0n)
  );
  const rows = [...new Set(differences)].filter((x) => x !== 0n);
  const hard = rows.filter((x) => !rows.some((y) => y !== x && subset(y, x)));
  const worlds = [0, ...hard.map((x) => differences.indexOf(x))];
  invariant.ok(columns.every((x) => !x || acts.some((y) => subset(x, y))));
  invariant.ok(rows.every((x) => hard.some((y) => subset(y, x))));
  return { moves, worlds };
}

export function identify(rows) {
  const columns = misses(rows);
  const oracle = minimum(columns);
  const { moves, worlds } = reduce(columns, rows.length);
  const ids = worlds.map((_, i) => i);
  const game = {
    states: worlds.length,
    initial: ids,
    answers: [[0], ids.slice(1)],
    commands: moves.map((i) =>
      worlds.map((w, k) => [k, Number(rows[w][i] !== rows[0][i]), k])
    ),
  };
  const result = validated.forest(game);
  invariant.equal(result.depth, oracle.tests.length);
  const tree = result.at(0n);
  invariant.ok(validated.accepts(game, result.certificate, tree));
  const tests = [];
  let path = tree;
  while (path[0] >= 0) {
    tests.push(moves[path[0]]);
    path = path[1].find(([r]) => r === 0)[1];
  }
  invariant.equal(path[0], -1);
  invariant.equal(tests.length, result.depth);
  invariant.equal(union(tests.map((i) => columns[i])), union(columns));
  const omitted = [];
  for (const k of tests) {
    const left = union(tests.filter((i) => i !== k).map((i) => columns[i]));
    const w = rows.findIndex((_, j) => columns[k] & bit(j) && !(left & bit(j)));
    invariant.ok(w > 0);
    omitted.push(w);
  }
  // Recheck every response on the unreduced inputs with an immediate
  // rejection on any differing answer, independent of the game engine.
  const direct = rows.map((row) => row.every((v, i) => v === rows[0][i]));
  invariant.deepEqual(
    rows.map((row) => tests.every((i) => row[i] === rows[0][i])),
    direct
  );
  const wrong = structuredClone(result.certificate);
  wrong.rows[0][1] = result.depth + 1;
  invariant.ok(!validated.valid(game, wrong));
  return {
    depth: result.depth,
    oracle,
    tests,
    omitted,
    moves,
    worlds,
    distinct: new Set(columns).size,
    priceRows: result.certificate.rows.length,
    target: direct.filter(Boolean).length,
  };
}
