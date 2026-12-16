import invariant from "node:assert/strict";
import { hold } from "../conflict/hold.mjs";
import { replay } from "../forest/language.mjs";
import { enumerate } from "../forest/oracle.mjs";
import slack from "../forest/slack.json";
import { audit } from "./audit.mjs";
import { census } from "./compare.mjs";
import { costs, implementation } from "./cost.mjs";
import { controls, examples } from "./examples.mjs";
import { closed } from "./induction.mjs";
import { solve } from "./language.mjs";
import { oracle } from "./oracle.mjs";
import { complete, shortest } from "./ordered.mjs";

const games = census();
const cost = costs(),
  code = implementation();
const counts = games.count;
invariant.equal(cost.joint.count, counts.classes);
invariant.equal(cost.apart.count, counts.separateTables);
invariant.equal(cost.top, counts.games);
invariant.equal(cost.bottom, 89_835);
const fair = cost.apart.count - cost.top - cost.bottom;
invariant.equal(fair - cost.joint.count, cost.other);
const checked = controls();
const witness = examples().map(({ name, game, left, right, equal }) => {
  const out = solve(game);
  const tree = out.separate(left, right);
  invariant.equal(out.ids[left] === out.ids[right], equal, name);
  invariant.equal(tree === null, equal, name);
  if (!equal) {
    invariant.notEqual(out.check(left, tree), out.check(right, tree));
  }
  return { name, left, right, equal, tree };
});
const held = hold().map(({ id, game, depth, trees, traces }) => {
  const alphabet = game.commands.map((es) =>
    [...new Set(es.map((e) => e[1]))].toReversed()
  );
  const out = solve(game, alphabet);
  const actual = shortest(game, out);
  invariant.deepEqual(actual, { depth, trees });
  invariant.deepEqual(
    actual.trees.map((t) => replay(game, t)),
    traces
  );
  for (const t of actual.trees) {
    invariant.deepEqual(out.result(complete(t, alphabet)), {
      must: true,
      may: true,
    });
  }
  return { id, depth, trees: trees.length, traces: traces.flat().length };
});
const longer = shortest(slack, solve(slack));
invariant.deepEqual(longer, enumerate(slack));
invariant.equal(longer.trees.length, 2);
const bad = {
  states: 2,
  initial: [0, 1],
  answers: [[0], [1]],
  commands: [
    [
      [0, 0, 0],
      [1, 1, 1],
    ],
  ],
};
const base = solve(bad),
  vectors = oracle(bad);
invariant.ok(closed(bad, base, vectors));
const damaged = structuredClone(base.table);
const pair = damaged[base.ids[3]].calls[0];
pair[1] = pair[0];
invariant.equal(closed(bad, { ids: base.ids, table: damaged }, vectors), false);
invariant.equal(closed(bad, base, vectors.slice(1)), false);
invariant.ok(closed(bad, base, vectors));
const laws = audit();
const metrics = {
  laws: laws.proof.length === 22 && laws.rejected === 18,
  cases:
    counts.games === 131_072 &&
    counts.checks === 8 * counts.vectors &&
    counts.products > counts.checks,
  pairs:
    counts.pairs === counts.games * 28 &&
    counts.merged + counts.split === counts.pairs,
  examples:
    witness.length === 17 && witness.filter((x) => x.equal).length === 9,
  strict: counts.strict > 0 && counts.raw > counts.classes,
  coarse: counts.coarse > 0 && counts.rounds > 1,
  trees:
    counts.plans === 25_386 &&
    counts.traces === 70_240 &&
    counts.wins === 23_177 &&
    held[0].trees === 10 &&
    held[1].depth === null,
  hidden: counts.opposite > 0 && cost.other > 0,
  tests:
    checked.rows.length === witness.length &&
    checked.rows.some(
      (r) => r.name === "different possibilities" && r.a.accept !== r.b.accept
    ),
  parity: false,
  quarter:
    4 * cost.joint.count <= 3 * fair && cost.joint.sparse < cost.apart.sparse,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["parity", "quarter"]
);
console.log(
  JSON.stringify({
    metrics,
    games,
    cost,
    code,
    fair,
    held,
    longer,
    witness,
    checked,
    laws,
  })
);
