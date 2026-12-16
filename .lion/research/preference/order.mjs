// Only the strict comparison in the kernel specifies the order.
// A sign table suffices only for formulas that depend on comparisons to zero.
function signs(term) {
  if (typeof term === "boolean" || term === "descending") {
    return true;
  }
  if (!Array.isArray(term)) {
    return false;
  }
  const [op, ...args] = term;
  if (op === "cond") {
    return (
      args.length === 2 &&
      args[0][0] === "descending" &&
      args[1][0] === "else" &&
      args.every((a) => a.length === 2 && signs(a[1]))
    );
  }
  if (op === "and" || op === "or") {
    return args.every(signs);
  }
  return (
    ["number/greaterThan", "number/lessThan", "="].includes(op) &&
    args.length === 2 &&
    ["keyOrder", "valueOrder"].includes(args[0]) &&
    args[1] === 0
  );
}
export function derive(spec, interpret) {
  const fn = spec.functions.find((f) => f.name === "prefersByKey");
  if (
    !signs(fn.body) ||
    fn.params.map(([n]) => n).join() !== "descending,keyOrder,valueOrder"
  ) {
    throw new Error("order requires sign comparisons");
  }
  const prefer = interpret({ functions: [fn] }).prefersByKey;
  const tie = prefer(false, 0, 1) ? 1 : -1;
  const ascending = !prefer(false, -1, 0);
  // Refuse preferences for which the merged and ordered guard
  // implementations have no derivation. Include exact ties.
  for (const mode of [false, true]) {
    for (const k of [-1, 0, 1]) {
      for (const v of [-1, 0, 1]) {
        const wins = k === 0 ? v === tie : k === (mode === ascending ? -1 : 1);
        if (prefer(mode, k, v) !== wins) {
          throw new Error("nonlexicographic preference");
        }
      }
    }
  }
  // A rival that precedes this candidate wins a key tie. A later
  // rival loses it. The guard tests whether this rival can win.
  const threshold = (earlier) =>
    prefer(false, 0, earlier ? tie : -tie) ? ">" : ">=";
  const key = (mode) => (prefer(mode, 1, 0) ? "keyCmp" : "-1 * keyCmp");
  const order = tie < 0 ? ["a", "b"] : ["b", "a"];
  const args = order.map((id) => `plainOf(${id}.val)`);
  const parts = {
    min: String(ascending),
    max: String(!ascending),
    low: String(prefer(ascending, 1, 0)),
    high: String(prefer(!ascending, 1, 0)),
    window: `kind === "argMax" ? ${key(!ascending)} : ${key(ascending)}`,
    tie: `compareValues(pb[1], pa[1]) ${tie < 0 ? "<" : ">"} 0`,
    payload: `compareValues(${args.join(", ")})`,
    guard: `index < at ? "${threshold(true)}" : "${threshold(false)}"`,
  };
  return {
    prefer,
    parts,
    lower: (text) =>
      text.replace(/\$winner\("(\w+)"\)/g, (_, id) => {
        if (!Object.hasOwn(parts, id)) {
          throw new Error(id);
        }
        return parts[id];
      }),
  };
}
