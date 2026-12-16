// Closed sets of outcome vectors give an inductive certificate for *all*
// finite programs. Recompute the effect of every constructor directly
// from the ordered edges and source valuations, independently of the table.
export function closed(game, { ids, table }, vectors) {
  const code = (xs) => xs.reduce((s, b) => 2 * s + Number(b), 0);
  const names = new Set(vectors.map((v) => code(v.results)));
  if (
    (game.answers.length > 0 && !names.size) ||
    names.size !== vectors.length ||
    ids.length !== 8 ||
    table.length !== new Set(ids).size ||
    ids.some((i) => !table[i])
  ) {
    return false;
  }
  for (let a = 0; a < game.answers.length; a++) {
    const xs = ids.map((_i, k) => {
      const goal = game.answers[a];
      const required = k < 4;
      return [0, 1].every(
        (s) => !(k & (1 << s)) || goal.includes(s) === required
      );
    });
    if (
      !names.has(code(xs)) ||
      xs.some((x, i) => x !== table[ids[i]].returns[a])
    ) {
      return false;
    }
  }
  // Each reachable vector has a concrete witness. Any two such trees can
  // serve as the left and right continuation, including identical trees.
  for (const { results: x } of vectors) {
    for (const { results: y } of vectors) {
      for (const [c, edges] of game.commands.entries()) {
        let success = 0,
          failure = 0,
          enabled = 0;
        for (const [s, r, t] of edges) {
          const out = r ? y : x;
          if (!out[4 + (1 << t)]) {
            success |= 1 << s;
          }
          if (!out[1 << t]) {
            failure |= 1 << s;
          }
          enabled |= 1 << s;
        }
        failure |= 3 ^ enabled;
        let bits = 0;
        for (let k = 0; k < 8; k++) {
          const expected = (k & (k < 4 ? failure : success)) === 0;
          const pair = table[ids[k]].calls[c];
          // Query the generated transition at the corresponding child classes.
          const actual =
            pair !== null && x[ids.indexOf(pair[0])] && y[ids.indexOf(pair[1])];
          if (actual !== expected) {
            return false;
          }
          bits = 2 * bits + Number(expected);
        }
        if (!names.has(bits)) {
          return false;
        }
      }
    }
  }
  return true;
}
