// Independent proposal checker. The game and price table are external inputs.
// Reconstruct only the offered tree from the command relation, never the
// producer's clauses, saved evidence, index, or memoized continuation counts.
import { isDeepStrictEqual as same } from "node:util";
import { valid } from "../strategy/check.mjs";

export function accepts(game, certificate, tree) {
  try {
    if (!valid(game, certificate)) {
      return false;
    }
    const budget = certificate.rows[0][1];
    function walk(states, d, p) {
      if (!Array.isArray(p) || p.length !== 2) {
        return false;
      }
      const [move, children] = p;
      if (
        !Number.isSafeInteger(move) ||
        Object.is(move, -0) ||
        !Array.isArray(children)
      ) {
        return false;
      }
      if (move < 0) {
        return (
          children.length === 0 &&
          states.every((s) => game.answers[-move - 1].includes(s))
        );
      }
      if (!d) {
        return false;
      }
      const edges = game.commands[move].filter(([s]) => states.includes(s));
      if (states.some((s) => !edges.some((e) => e[0] === s))) {
        return false;
      }
      const labels = Array.from(new Set(edges.map((e) => e[1])));
      if (
        !same(
          labels,
          children.map((pair) => pair[0])
        )
      ) {
        return false;
      }
      return labels.every((r, i) => {
        const pair = children[i];
        const next = edges.filter((e) => e[1] === r).map((e) => e[2]);
        return (
          Array.isArray(pair) && pair.length === 2 && walk(next, d - 1, pair[1])
        );
      });
    }
    return budget !== null && walk(game.initial, budget, tree);
  } catch {
    return false;
  }
}
