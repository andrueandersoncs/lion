import { ask, bind, evaluate, give } from "./trace.mjs";

// Commands are [relation, column prefix, check absence]. Relations have
// fixed arity, ordered immutable rows, and at most one row per full key.
export const source =
  (facts) =>
  ([name, prefix, negative]) => {
    const matches = facts[name].filter((row) =>
      prefix.every((value, i) => row[i] === value)
    );
    if (negative) {
      return matches.length ? [] : [[]];
    }
    return matches;
  };
export const lookup = (name, ...prefix) => ask([name, prefix, false]);
export const absent = (name, ...prefix) => ask([name, prefix, true]);
export const pair = bind(lookup("edge"), ([x, y]) =>
  bind(lookup("edge", y), ([, z]) => give([x, z]))
);
export const open = bind(pair, ([x, z]) =>
  bind(absent("bar", x, z), () => give([x, z]))
);

// Repeating a vertex cannot be necessary for reachability. This bound
// would be wrong for the question asking for every possible walk.
export const reachable = bind(lookup("ground"), ([x]) => {
  function visit(v, seen) {
    return ask(["move", v, seen], ([, w]) =>
      w === undefined ? give([v]) : visit(w, [...seen, v])
    );
  }
  return visit(x, []);
});
export const pathSource = (facts) => (q) => {
  const [name, v, seen] = q;
  if (name !== "move") {
    return source(facts)(q);
  }
  return [
    [v],
    ...facts.edge.filter(([a, b]) => a === v && a !== b && !seen.includes(b)),
  ];
};

export function unique(proofs) {
  return [
    ...new Map(
      proofs.map(({ answer }) => [JSON.stringify(answer), answer])
    ).values(),
  ];
}
export const pairs = (edge) =>
  unique(evaluate(pair, source({ edge })).proofs).sort(
    ([a, b], [c, d]) => a - c || b - d
  );
