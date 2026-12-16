import { validate } from "../strategy/game.mjs";

// Each inner list is a conjunction of required inputs. The outer list is
// a disjunction. Keep only inclusion-minimal terms of the upward closure.
const ids = (n) => Array.from({ length: n }, (_, i) => i);
export const contains = (xs, part) => part.every((x) => xs.includes(x));
export const holds = (family, xs) => family.some((part) => contains(xs, part));
export function sum(terms) {
  const result = [];
  for (const part of terms
    .map((t) => Array.from(new Set(t)).sort((a, b) => a - b))
    .sort((a, b) => a.length - b.length)) {
    if (!holds(result, part)) {
      result.push(part);
    }
  }
  return result;
}
export const product = (groups) =>
  groups.reduce(
    (acc, group) => sum(acc.flatMap((a) => group.map((b) => a.concat(b)))),
    [[]]
  );
const oneOf = (xs) => xs.map((x) => [x]);
export const hit = (groups) => product(groups.map(oneOf));
export const substitute = (family, image) =>
  sum(family.flatMap((edge) => product(edge.map(image))));

// Each answer is defeated by a world where it fails. With no answers,
// every nonempty belief fails and the impossible belief remains harmless.
export function missing(worlds, answers) {
  return answers.length
    ? hit(answers.map((answer) => worlds.filter((x) => !answer.includes(x))))
    : oneOf(worlds);
}

function command(worlds, edges) {
  const absent = oneOf(worlds.filter((x) => !edges.some(([s]) => s === x)));
  const replies = Array.from(new Set(edges.map(([, r]) => r)));
  return (later) =>
    sum(
      absent.concat(
        replies.flatMap((r) =>
          substitute(later, (t) =>
            oneOf(
              edges
                .filter(([, label, to]) => r === label && t === to)
                .map(([s]) => s)
            )
          )
        )
      )
    );
}

// The same list represents failure for *all* possible starting beliefs.
// Stop on semantic equality. Edge order is not public. Reply order is.
export function reasons(game) {
  validate(game);
  const worlds = ids(game.states),
    now = missing(worlds, game.answers);
  const actions = game.commands.map((edges) => command(worlds, edges));
  const layers = [now];
  for (;;) {
    const last = layers.at(-1);
    const next = product([now, ...actions.map((step) => step(last))]);
    if (last.every((edge) => holds(next, edge))) {
      return layers;
    }
    layers.push(next);
  }
}

export function prices(game, atoms) {
  const levels = reasons(game);
  return atoms.map(({ states }) => {
    const d = levels.findIndex((layer) => !holds(layer, states));
    return [states, d < 0 ? null : d];
  });
}

// A row lists the tests whose result would differ from the actual
// result in an alternative world. Keeping one per violation suffices.
// If the row is empty, no set of those tests can ever suffice.
export function requireFor(failures, changed) {
  return hit(sum(failures.map(changed)));
}

export function analyze(game) {
  const levels = reasons(game);
  return levels.map((family) => {
    const conflicts = family.filter((edge) => contains(game.initial, edge));
    return { conflicts, exclusions: hit(conflicts) };
  });
}
if (import.meta.main) {
  console.log(JSON.stringify(analyze(JSON.parse(process.argv[2]))));
}
