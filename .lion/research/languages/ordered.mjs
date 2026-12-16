import { mask } from "./language.mjs";

// The minimum language table supplies all return and command choices.
// Original ordered occurrences supply live reply order and prune only the
// unused continuations. Equal languages need not agree on those details.
export function shortest(game, { ids, depth, table, alphabet }) {
  const start = mask(game.initial);
  function* visit(x, left) {
    const row = table[ids[x]];
    for (const [i, accepted] of row.returns.entries()) {
      if (accepted) {
        yield [-1 - i, []];
      }
    }
    if (!left) {
      return;
    }
    for (const [move, children] of row.calls.entries()) {
      if (!children) {
        continue;
      }
      const next = new Map();
      for (const [s, r, t] of game.commands[move]) {
        if (x & (1 << s)) {
          next.set(r, (next.get(r) ?? 0) | (1 << t));
        }
      }
      const entries = [...next];
      function* extend(i, prefix) {
        if (i === entries.length) {
          yield [move, prefix];
          return;
        }
        const [r, y] = entries[i];
        if (ids[y] !== children[alphabet[move].indexOf(r)]) {
          throw new Error("Occurrence mismatch");
        }
        if (depth[y] === null || depth[y] >= left) {
          return;
        }
        for (const branch of visit(y, left - 1)) {
          yield* extend(i + 1, [...prefix, [r, branch]]);
        }
      }
      yield* extend(0, []);
    }
  }
  const d = depth[start];
  return { depth: d, trees: d === null ? [] : [...visit(start, d)] };
}
export function complete([move, children], alphabet) {
  if (move < 0) {
    return move;
  }
  const replies = alphabet === undefined ? [0, 1] : alphabet[move];
  const seen = new Set();
  const result = [move, ...replies.map(() => -1)];
  for (const [r, branch] of children) {
    const slot = replies.indexOf(r);
    if (slot < 0 || seen.has(slot)) {
      throw new TypeError("Invalid reply");
    }
    seen.add(slot);
    result[1 + slot] = complete(branch, alphabet);
  }
  return result;
}
