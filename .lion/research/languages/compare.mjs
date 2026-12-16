import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { replay } from "../forest/language.mjs";
import { enumerate } from "../forest/oracle.mjs";
import { games } from "../strategy/oracle.mjs";
import { closed } from "./induction.mjs";
import { accepts, refine, solve } from "./language.mjs";
import { oracle } from "./oracle.mjs";
import { complete, shortest } from "./ordered.mjs";
export function census() {
  const count = {
    games: 0,
    states: 0,
    classes: 0,
    separateTables: 0,
    raw: 0,
    vectors: 0,
    products: 0,
    checks: 0,
    pairs: 0,
    merged: 0,
    split: 0,
    coarse: 0,
    strict: 0,
    opposite: 0,
    rounds: 0,
    plans: 0,
    wins: 0,
    traces: 0,
  };
  const histogram = {};
  const first = {};
  const hash = createHash("sha256");
  for (const game of games()) {
    const solved = solve(game);
    const { table, ids, history, nodes, separate, check } = solved;
    const vectors = oracle(game);
    invariant.ok(closed(game, solved, vectors));
    count.products += vectors.length ** 2 * game.commands.length;
    const raw = refine(nodes).at(-1);
    count.games++;
    count.states += ids.length;
    count.classes += table.length;
    count.separateTables +=
      new Set(ids.slice(0, 4)).size + new Set(ids.slice(4)).size;
    count.raw += new Set(raw).size;
    count.vectors += vectors.length;
    count.rounds = Math.max(count.rounds, history.length - 1);
    histogram[table.length] = (histogram[table.length] ?? 0) + 1;
    for (const { results, tree } of vectors) {
      for (const [i, expected] of results.entries()) {
        invariant.equal(check(i, tree), expected);
        count.checks++;
      }
    }
    for (let i = 0; i < ids.length; i++) {
      for (let j = 0; j < i; j++) {
        count.pairs++;
        const same = vectors.every((v) => v.results[i] === v.results[j]);
        invariant.equal(same, ids[i] === ids[j]);
        const witness = separate(i, j);
        if (same) {
          count.merged++;
          invariant.equal(witness, null);
          if (i > 4 && j < 4 && j > 0) {
            count.opposite++;
          }
          if (raw[i] !== raw[j]) {
            count.strict++;
            first.strict ??= { game, i, j };
          }
        } else {
          count.split++;
          invariant.notEqual(raw[i], raw[j]);
          invariant.ok(witness !== null);
          invariant.notEqual(
            accepts(nodes, i, witness),
            accepts(nodes, j, witness)
          );
          invariant.notEqual(check(i, witness), check(j, witness));
          if (history[0][i] === history[0][j]) {
            count.coarse++;
            first.coarse ??= { game, i, j, witness };
          }
        }
      }
    }
    const original = enumerate(game);
    const result = shortest(game, solved);
    invariant.deepEqual(result, original);
    count.wins += Number(result.depth !== null);
    for (const tree of result.trees) {
      const { must, may } = solved.result(complete(tree));
      invariant.ok(must && may);
      count.plans++;
      count.traces += replay(game, tree).length;
    }
    hash.update(JSON.stringify([game, original]));
  }
  return { count, histogram, first, digest: hash.digest("hex") };
}
if (import.meta.main) {
  console.log(JSON.stringify(census()));
}
