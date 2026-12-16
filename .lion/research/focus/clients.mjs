// Independent client for the same four questions. The existential asks
// about the whole relation, not a disjunction of today's witnesses.
export function native(view, column, selected, tuples, before) {
  const [relation, ...variables] = view;
  const value = selected[column],
    others = variables.filter((_, i) => i !== column);
  const pattern = [
    relation,
    ...variables.map((v, i) => (i === column ? value : v)),
  ];
  const absent = ["not", others.length ? ["exists", others, pattern] : pattern];
  const atoms = (y) =>
    tuples.filter((xs) => xs[column] === y).map((xs) => [relation, ...xs]);
  const names = [...new Set(tuples.map((t) => t[column]))].filter(
    (y) => y !== value
  );
  const all = (xs) => (xs.length === 1 ? xs[0] : ["and", ...xs]);
  // Choose exactly n members of this list, using both signs.
  function exact(y, n) {
    const facts = atoms(y);
    const choices = [];
    function choose(i, left, tests) {
      if (i === facts.length) {
        if (!left) {
          choices.push(all(tests));
        }
        return;
      }
      if (left) {
        choose(i + 1, left - 1, [...tests, facts[i]]);
      }
      if (facts.length - i > left) {
        choose(i + 1, left, [...tests, ["not", facts[i]]]);
      }
    }
    choose(0, n, []);
    return choices.length === 1 ? choices[0] : ["or", ...choices];
  }
  return {
    remove: ["not", [relation, ...selected]],
    absent,
    single: exact(value, 1),
    protect: all([
      absent,
      ...names.map((y) =>
        exact(y, before.values.filter((v) => v === y).length)
      ),
    ]),
  };
}
