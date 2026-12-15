// CHOICE.1. Count changes of answers, not storage writes.
import { deepStrictEqual as equal } from "node:assert/strict";

const range = (n) => Array.from({ length: n }, (_, i) => i);
const states = range(4);
const bits = [0, 1];
const alice = (x) => x >> 1;
const bob = (x) => x & 1;
// (Alice, Bob) ↔ (Alice, Alice xor Bob). The inverse is the same map.
const recode = (x) => x ^ alice(x);

export function setters() {
  const totals = {
    setters: 0,
    successful: 0,
    stable: 0,
    overwrite: 0,
    invariant: 0,
  };
  const survivors = [];
  // Each table has four initial states times two desired values, four outputs each.
  for (let code = 0; code < 4 ** 8; code++) {
    const put = (s, a) => (code >> (2 * (s * 2 + a))) & 3;
    totals.setters++;
    if (!states.every((s) => bits.every((a) => alice(put(s, a)) === a))) {
      continue;
    }
    totals.successful++;
    if (!states.every((s) => put(s, alice(s)) === s)) {
      continue;
    }
    totals.stable++;
    if (
      !states.every((s) =>
        bits.every((a) => bits.every((b) => put(put(s, a), b) === put(s, b)))
      )
    ) {
      continue;
    }
    totals.overwrite++;
    if (
      states.every((s) =>
        bits.every((a) => put(recode(s), a) === recode(put(s, a)))
      )
    ) {
      totals.invariant++;
    }
    const keepBob = states.every((s) =>
      bits.every((a) => bob(put(s, a)) === bob(s))
    );
    const keepParity = states.every((s) =>
      bits.every((a) => bob(recode(put(s, a))) === bob(recode(s)))
    );
    survivors.push({
      keepBob,
      keepParity,
      fromBob: put(1, 1),
      table: states.map((s) => bits.map((a) => put(s, a))),
    });
  }
  equal(survivors.map((s) => [s.keepBob, s.keepParity, s.fromBob]).sort(), [
    [false, true, 2],
    [true, false, 3],
  ]);
  return { totals, survivors };
}

const subset = (a, b) => (a & b) === a;
const size = (mask) => mask.toString(2).split("1").length - 1;
const minimal = (options, loss) =>
  options.filter(
    (x) => !options.some((y) => loss(y) !== loss(x) && subset(loss(y), loss(x)))
  );
const least = (options, loss) =>
  options.filter((x) => options.every((y) => subset(loss(x), loss(y))));

export function policies() {
  const table = { goal: [], meaning: [], fields: [], count: [] };
  for (const [start, options, encode, decode, names] of [
    [1, [3, 2], (x) => x, (x) => x, ["add", "replace"]],
    [1, [3, 2], recode, recode, ["add", "replace"]],
    [0, [4, 3], (x) => x, (x) => x, ["Alice", "Bob+Carol"]],
  ]) {
    const raw = (x) => encode(start) ^ encode(x);
    const named = (x) => decode(encode(start)) ^ decode(encode(x));
    const labels = (xs) => xs.map((x) => names[options.indexOf(x)]);
    table.goal.push(names);
    table.meaning.push(labels(minimal(options, named)));
    table.fields.push(labels(minimal(options, raw)));
    table.count.push(
      labels(
        options.filter((x) =>
          options.every((y) => size(raw(x)) <= size(raw(y)))
        )
      )
    );
  }
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const results = {
    signatures: new Set(
      Object.values(table).map((row) => JSON.stringify(row.slice(1)))
    ).size,
    rawReversal:
      same(table.fields[0], ["add"]) && same(table.fields[1], ["replace"]),
    transportStable:
      same(table.meaning[0], ["add"]) &&
      same(table.meaning[0], table.meaning[1]),
  };
  return { results, table };
}

const permutations = (xs) =>
  xs.length === 0
    ? [[]]
    : xs.flatMap((x, i) =>
        permutations(xs.toSpliced(i, 1)).map((ys) => [x, ...ys])
      );
// Complementing a Boolean test preserves its changed pairs. Representatives
// are the seven nonconstant truth tables with 0 at state zero.
const tests = range(7).map((i) => 2 * (i + 1));
const truth = (test, x) => (test >> x) & 1;
const encodings = permutations(states).map((encode) => {
  const inverse = states.map((x) => encode.indexOf(x));
  // Compute the transported observations directly on the encoded state space.
  const answers = states.map((y) =>
    tests.reduce((mask, t, i) => mask | (truth(t, inverse[y]) << i), 0)
  );
  return { encode, answers };
});
const enabled = (mask, i) => Boolean(mask & (1 << i));
export function sweep() {
  const results = {
    comparisons: 0,
    forcedErrors: 0,
    weightErrors: 0,
    transportChecks: 0,
    transportErrors: 0,
    allTestsTies: 0,
    allTestsNoLeast: 0,
  };
  const histogram = [0, 0, 0, 0, 0];
  for (const start of states) {
    const changed = states.map((x) =>
      tests.reduce(
        (mask, t, i) =>
          truth(t, x) === truth(t, start) ? mask : mask | (1 << i),
        0
      )
    );
    for (let allowed = 1; allowed < 16; allowed++) {
      const options = states.filter((x) => enabled(allowed, x));
      for (let family = 0; family < 128; family++) {
        results.comparisons++;
        const loss = (x) => changed[x] & family;
        const winners = least(options, loss);
        histogram[winners.length]++;
        const forced = options.reduce((mask, x) => mask & loss(x), family);
        const exact = options.filter((x) => loss(x) === forced);
        if (JSON.stringify(winners) !== JSON.stringify(exact)) {
          results.forcedErrors++;
        }
        // Weight one distinction 8 and all others 1. Any extra loss a
        // competitor avoids must then defeat the candidate for that weighting.
        const byWeight = options.filter((x) =>
          tests.every((_, i) => {
            const score = (y) => size(loss(y)) + (enabled(loss(y), i) ? 7 : 0);
            return options.every((y) => score(x) <= score(y));
          })
        );
        if (JSON.stringify(winners) !== JSON.stringify(byWeight)) {
          results.weightErrors++;
        }
        for (const { encode, answers } of encodings) {
          results.transportChecks++;
          const moved = options.map((x) => encode[x]);
          const newLoss = (y) => family & (answers[y] ^ answers[encode[start]]);
          const best = least(moved, newLoss);
          if (
            options.some(
              (x) =>
                loss(x) !== newLoss(encode[x]) ||
                winners.includes(x) !== best.includes(encode[x])
            )
          ) {
            results.transportErrors++;
          }
        }
        if (family === 127 && !options.includes(start) && options.length > 1) {
          if (minimal(options, loss).length === options.length) {
            results.allTestsTies++;
          }
          if (winners.length === 0) {
            results.allTestsNoLeast++;
          }
        }
      }
    }
  }
  equal(encodings.length, 24);
  return { results, histogram };
}
if (import.meta.main) {
  console.log(
    JSON.stringify({ laws: setters(), choices: policies(), cases: sweep() })
  );
}
