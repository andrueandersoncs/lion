// One fixed public edit set is chosen before learning anything private.
// A guarded occurrence is [source, reply, target, ...signed literals].
// Literal k requires edit k, -k its absence. Edits are numbered from one.
import { validate } from "../strategy/game.mjs";
import { forest } from "./language.mjs";

export function project(spec, edits) {
  const { costs, commands, ...rest } = spec;
  const ok = (k) => Number.isSafeInteger(k) && k > 0;
  const atom = (k) => ok(k) && k <= costs.length;
  if (
    !(
      Array.isArray(costs) &&
      Array.isArray(edits) &&
      Array.from(costs).every(ok) &&
      Array.from(edits).every(atom)
    ) ||
    new Set(edits).size !== edits.length
  ) {
    throw new RangeError("Bad edit");
  }
  validate({
    ...rest,
    commands: commands.map((edges) =>
      edges.map((edge) => {
        if (!Array.isArray(edge)) {
          throw new TypeError("Invalid guarded occurrence");
        }
        return edge.slice(0, 3);
      })
    ),
  });
  const concrete = commands.map((edges) =>
    edges.flatMap(([s, r, t, ...needs]) => {
      if (!needs.every((k) => atom(Math.abs(k)) && Number.isSafeInteger(k))) {
        throw new RangeError("Unknown premise");
      }
      return needs.every((k) => edits.includes(Math.abs(k)) === k > 0)
        ? [[s, r, t]]
        : [];
    })
  );
  const game = structuredClone({ ...rest, commands: concrete });
  validate(game);
  return game;
}

export function changes(spec) {
  let least = null,
    choices = [];
  function visit(index, price, edits) {
    if (least !== null && price > least) {
      return;
    }
    if (index < spec.costs.length) {
      visit(index + 1, price, edits);
      visit(index + 1, price + BigInt(spec.costs[index]), [
        ...edits,
        index + 1,
      ]);
      return;
    }
    const game = project(spec, edits);
    const answer = forest(game);
    if (!answer.count) {
      return;
    }
    if (price !== least) {
      choices = [];
    }
    least = price;
    choices.push({ edits, game, answer });
  }
  visit(0, 0n, []);
  return { least, choices };
}
