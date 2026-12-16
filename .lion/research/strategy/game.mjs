// GF.STRATEGY. States are private. Actors can condition on their own
// choices and public replies. A return is observable and ends execution.
const id = (x) => Number.isSafeInteger(x) && x >= 0 && !Object.is(x, -0);
const list = (xs, p) => Array.isArray(xs) && Array.from(xs).every(p);
export function validate(game) {
  const { states, initial, answers, commands } = game;
  const state = (x) => id(x) && x < states;
  const belief = (xs) =>
    list(xs, state) && xs.every((x, i) => i === 0 || xs[i - 1] < x);
  const edge = (e) =>
    Array.isArray(e) &&
    e.length === 3 &&
    state(e[0]) &&
    id(e[1]) &&
    state(e[2]);
  if (
    Object.keys(game).length !== 4 ||
    !["answers", "commands", "initial", "states"].every((k) =>
      Object.hasOwn(game, k)
    ) ||
    !id(states) ||
    !belief(initial) ||
    initial.length === 0 ||
    !list(answers, belief) ||
    !list(commands, (c) => list(c, edge))
  ) {
    throw new Error("Invalid game or empty knowledge");
  }
}
