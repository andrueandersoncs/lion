import invariant from "node:assert/strict";
import { isDeepStrictEqual as equal } from "node:util";
import { route } from "./backend.mjs";
import { hold } from "./hold.mjs";
import {
  analyze,
  hit,
  holds,
  missing,
  reasons,
  requireFor,
} from "./language.mjs";
import { observers } from "./observers.mjs";

const bit = (mask, i) => Boolean(mask & (1 << i));
const mask = (edge) => edge.reduce((m, x) => m + 2 ** x, 0);
const sorted = (edges) => edges.slice().sort((a, b) => mask(a) - mask(b));
const inputs = Array.from({ length: 8 }, (_, i) => i);
const support = (bits) => [0, 1, 2].filter((i) => bit(bits, i));
function smallest(ids) {
  return ids
    .filter((i) => !ids.some((j) => i !== j && (i & j) === j))
    .map(support);
}
export function features() {
  let questions = 0,
    assumptions = 0,
    changes = 0,
    aliases = 0;
  for (let table = 0; table < 256; table++) {
    for (const actual of inputs) {
      const opposite = (x) => bit(table, x) !== bit(table, actual);
      const failures = inputs.filter(opposite);
      const fixes = requireFor(failures, (x) => support(x ^ actual));
      const contrasts = hit(fixes);
      const preserve = inputs.filter((m) =>
        inputs.every((x) => ((x ^ actual) & m) !== 0 || !opposite(x))
      );
      const altered = inputs.filter((m) => opposite(m ^ actual));
      invariant.deepEqual(sorted(fixes), smallest(preserve));
      invariant.deepEqual(sorted(contrasts), smallest(altered));
      for (const m of inputs) {
        invariant.equal(holds(fixes, support(m)), preserve.includes(m));
        if (holds(contrasts, support(m)) && !opposite(m ^ actual)) {
          aliases++;
        }
      }
      questions++;
      assumptions += fixes.length;
      changes += contrasts.length;
    }
  }
  const hidden = requireFor([1], () => []);
  invariant.deepEqual(hidden, []);
  return { questions, assumptions, changes, aliases };
}

export function cases() {
  const worlds = [0, 1, 2],
    answers = [
      [0, 1],
      [1, 2],
      [0, 2],
    ];
  const game = (commands) => ({
    states: 3,
    initial: worlds,
    answers,
    commands,
  });
  const reveal = worlds.map((x) => [x, Number(x === 0), x]);
  const blind = worlds.map((x) => [x, 0, x]);
  const left = game([reveal]),
    right = game([blind]);
  const now = missing(worlds, answers);
  invariant.deepEqual(now, [[0, 1, 2]]);
  invariant.deepEqual(missing(worlds, []), [[0], [1], [2]]);
  invariant.deepEqual(missing(worlds, [[]]), [[0], [1], [2]]);
  invariant.deepEqual(missing(worlds, [worlds]), []);
  invariant.deepEqual(reasons(left), [now, []]);
  invariant.deepEqual(reasons(right), [now]);
  invariant.deepEqual(reasons(game([reveal.slice(1)])), [now]);
  const reversed = { ...left, answers: answers.toReversed() };
  const renamed = { ...left, answers: [answers[1], answers[0], answers[2]] };
  const reordered = game([reveal.toReversed()]);
  const duplicate = game([[...reveal, reveal[0]]]);
  const baseline = route.forest(left);
  const expected = baseline.at(0n);
  for (const rival of [reversed, renamed, reordered, duplicate]) {
    invariant.deepEqual(reasons(left), reasons(rival));
    invariant.equal(route.valid(rival, baseline.certificate), false);
  }
  // The first reversal test failed. Both outer answers are legal only
  // on the singleton after this read. Even the second tree agrees.
  const reversedResult = route.forest(reversed);
  invariant.deepEqual(
    reversedResult.certificate.rows,
    baseline.certificate.rows
  );
  invariant.deepEqual(reversedResult.at(0n), expected);
  invariant.deepEqual(reversedResult.at(1n), baseline.at(1n));
  invariant.notDeepEqual(route.forest(renamed).at(0n), expected);
  invariant.notDeepEqual(route.forest(reordered).at(0n), expected);
  invariant.deepEqual(route.forest(duplicate).at(0n), expected);
  invariant.notDeepEqual(
    route.outcomes(duplicate, expected),
    route.outcomes(left, expected)
  );
  invariant.equal(
    route.accepts(left, baseline.certificate, [0, expected[1].slice(1)]),
    false
  );
  const all = analyze(left);
  const faulty = now.flatMap((edge) => (edge.length <= 2 ? [edge] : []));
  invariant.equal(holds(faulty, worlds), false);
  invariant.equal(holds(now, worlds), true);
  invariant.deepEqual(hit(hit(now)), now);
  const wide = Array.from({ length: 16 }, (_, i) => i);
  const many = missing(
    wide,
    inputs.map((i) => wide.filter((x) => Math.floor(x / 2) !== i))
  );
  invariant.equal(many.length, 256);
  return {
    left,
    right,
    all,
    expected,
    renamed: route.forest(renamed).at(0n),
    reordered: route.forest(reordered).at(0n),
    changed: route.outcomes(duplicate, expected),
    original: route.outcomes(left, expected),
    count: String(baseline.count),
    wide: many.length,
  };
}

export function held() {
  return hold().map(({ id, game, trees, depth, traces, losing }) => {
    const proof = route.forest(game);
    const layers = analyze(game);
    invariant.equal(proof.depth, depth);
    invariant.equal(proof.count, BigInt(trees.length));
    invariant.ok(route.valid(game, proof.certificate));
    for (const [i, tree] of trees.entries()) {
      invariant.deepEqual(proof.at(BigInt(i)), tree);
      invariant.deepEqual(route.outcomes(game, tree), traces[i]);
      invariant.ok(route.accepts(game, proof.certificate, tree));
    }
    for (const [d, expected] of losing.entries()) {
      const { conflicts, exclusions } = layers[Math.min(d, layers.length - 1)];
      invariant.deepEqual(sorted(conflicts), expected);
      invariant.deepEqual(sorted(hit(exclusions)), expected);
    }
    return {
      id,
      depth,
      treeCount: trees.length,
      traces: traces.flat().length,
      layers,
    };
  });
}
export function projections() {
  const data = observers();
  const levels = {};
  for (const [kind, answers] of Object.entries(data.answers)) {
    const bad = missing(inputs, answers);
    invariant.ok(bad.every((edge) => edge.length === 2));
    const block = new Set();
    for (const group of answers) {
      for (const i of group) {
        invariant.ok(!block.has(i));
        block.add(i);
        for (const j of inputs) {
          invariant.equal(holds(bad, [i, j]), !group.includes(j));
        }
      }
    }
    invariant.deepEqual(block, new Set(inputs));
    const labels = inputs.map((i) =>
      answers.findIndex((row) => row.includes(i))
    );
    const tests = Object.values(data.answers);
    const disclosures = requireFor(bad, ([a, b]) =>
      tests.flatMap((families, i) =>
        families.some((xs) => xs.includes(a) && xs.includes(b)) ? [] : [i]
      )
    );
    for (let mask = 0; mask < 2 ** tests.length; mask++) {
      const available = tests.flatMap((_, i) => (bit(mask, i) ? [i] : []));
      const good = inputs.every((i) =>
        inputs.every(
          (j) =>
            labels[i] === labels[j] ||
            available.some(
              (k) => !tests[k].some((row) => row.includes(i) && row.includes(j))
            )
        )
      );
      invariant.equal(holds(disclosures, available), good);
    }
    levels[kind] = { bad, disclosures };
  }
  invariant.deepEqual(levels.equality.bad, []);
  invariant.ok(levels.keys.bad.length > 0);
  invariant.ok(!equal(levels.keys.bad, levels.proof.bad));
  return { levels, data };
}
if (import.meta.main) {
  console.log(
    JSON.stringify({
      features: features(),
      cases: cases(),
      held: held(),
      projections: projections(),
    })
  );
}
