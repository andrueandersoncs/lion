// No dependency on the compiler, saturation algorithm or search.
// Supplied rows give local ranks. All successors have to be present,
// including the successors of suboptimal or losing enabled commands.
import { isDeepStrictEqual as equal } from "node:util";
import { validate } from "./game.mjs";

function inspect(game, cert) {
  validate(game);
  const { basis, rows } = cert;
  if (
    Object.keys(cert).length !== 2 ||
    !equal(basis, game) ||
    !Array.isArray(rows)
  ) {
    return false;
  }
  const known = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 3) {
      return false;
    }
    const [b, d] = row;
    if (
      !(
        Array.isArray(b) &&
        (d === null ||
          (Number.isSafeInteger(d) &&
            d >= 0 &&
            d < rows.length &&
            !Object.is(d, -0)))
      )
    ) {
      return false;
    }
    known.set(JSON.stringify(b), d);
  }
  const required = new Set([JSON.stringify(game.initial)]);
  let knownIndex = 0;
  for (const key of required) {
    if (!known.has(key)) {
      return false;
    }
    const b = JSON.parse(key);
    const depth = known.get(key);
    let price = Number.POSITIVE_INFINITY,
      picks = [];
    function offer(cost, choice) {
      if (!Number.isFinite(cost)) {
        return;
      }
      if (cost < price) {
        price = cost;
        picks = [];
      }
      if (cost === price) {
        picks.push(choice);
      }
    }
    for (const [i, returns] of game.answers.entries()) {
      if (b.every((s) => returns.includes(s))) {
        offer(0, -i - 1);
      }
    }
    for (const [i, c] of game.commands.entries()) {
      if (b.some((s) => !c.some((e) => e[0] === s))) {
        continue;
      }
      const active = c.filter((e) => b.includes(e[0]));
      const replies = new Set(active.map((e) => e[1]));
      let cost = 0;
      for (const label of replies) {
        const outputs = active.filter((e) => e[1] === label).map((e) => e[2]);
        const target = JSON.stringify(
          [...new Set(outputs)].sort((x, y) => x - y)
        );
        required.add(target);
        if (!known.has(target)) {
          return false;
        }
        const child = known.get(target);
        cost =
          child === null ? Number.POSITIVE_INFINITY : Math.max(cost, child + 1);
      }
      offer(cost, i);
    }
    if ((price === Number.POSITIVE_INFINITY ? null : price) !== depth) {
      return false;
    }
    const actual = rows[knownIndex++];
    if (!equal(actual, [b, depth, picks])) {
      return false;
    }
  }
  return required.size === rows.length;
}

export function valid(game, certificate) {
  try {
    return inspect(game, certificate);
  } catch {
    return false;
  }
}
