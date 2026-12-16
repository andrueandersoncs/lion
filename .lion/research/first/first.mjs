// A case inspects the worlds left by earlier cases. Handlers run before
// anything asks for the negative branch, including a solver or error.
export function partition(p, remaining, test) {
  const hit = p.restrict(p.and(remaining, test));
  p.emit(hit);
  return p.restrict(p.and(remaining, p.not(test)));
}
export function first(p, items, initial) {
  let remaining = initial;
  for (const item of items) {
    const test = p.read(item, remaining);
    remaining = partition(p, remaining, test);
    if (p.done(remaining)) {
      return;
    }
  }
  p.finish(remaining);
}

// Specialize the same recurrence to a lexical host loop. Keep the original
// guard, choice of callbacks, early exit policy, and fallback in the caller.
export function loop({ bind, test, predicate, project, collection, stop }) {
  const rest = collection ? "notYet" : "before";
  const hit = collection ? "hit" : "here";
  const visible = collection ? hit : "reachable";
  const lines = [`for (${bind}) {`, test];
  const next = partition(
    {
      and: (x, y) => `and(${x}, ${y})`,
      not: (x) => `not(${x})`,
      restrict: (x) => (collection ? `pruneFormula(${x}, ctx)` : x),
      emit: (x) => {
        lines.push(`  const ${hit} = ${x};`);
        if (!collection) {
          const extra = stop ? " || hasGuard" : "";
          if (stop) {
            lines.push(
              "  const hasGuard = where.guard.some((conj) => conj.length > 0);"
            );
          }
          lines.push(
            "  const reachable =",
            `    where.depth > 1${extra}`,
            "      ? pruneFormula(and(where.guard, here), where.context)",
            "      : and(where.guard, here);"
          );
        }
        lines.push(`  if (${visible}.length > 0) {`, project, "  }");
      },
    },
    rest,
    predicate
  );
  lines.push(`  ${rest} = ${next};`);
  const empty = `${rest}.length === 0`;
  if (stop) {
    lines.push(
      "  if (",
      `    ${empty} ||`,
      "    and(where.guard, before).length === 0 ||",
      "    otherwise",
      "  ) {"
    );
  } else {
    lines.push(`  if (${empty}) {`);
  }
  lines.push("    return out;", "  }", "}");
  return lines.join("\n");
}
