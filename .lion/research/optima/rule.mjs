// Meaning of a binary decision. Edge weight is paid on selection.
// Infinity means impossible. The labels are for the two continuations.
export const choice = {
  terminals: ["Number.POSITIVE_INFINITY", "0"],
  edges: [
    ["l", "low", false],
    ["h", "high", true],
  ],
  combine: (left, right) => `Math.min(${left}, ${right})`,
};

export function emit(keep, rule = choice) {
  const entries = rule.terminals.map((c, i) => {
    const result = keep ? `{ root: ${i}, cost: ${c} }` : c;
    return `    [${i}, ${result}],`;
  });
  const prices = rule.edges.map(([id, name, paid]) => {
    const q = keep ? `${name}.cost` : `visit(${id})`;
    if (!paid) {
      return q;
    }
    // The implementation prints the debited operand first in the
    // scalar projection. The price itself is a local immutable number.
    return keep ? `${q} + price` : `price + ${q}`;
  });
  const best = rule.combine(...prices);
  const inputs = rule.edges.map(
    ([id, name]) => `    const ${name} = suffix(${id}, i + 1);`
  );
  const select = rule.edges.map(
    ([, name], i) => `      cost === ${prices[i]} ? ${name}.root : 0`
  );
  return {
    entries: entries.join("\n"),
    decision: keep
      ? `${inputs.join("\n")}
    const cost = ${best};
    const root = d.branch(
      i,
${select.join(",\n")}
    );`
      : `    const value = ${best};`,
  };
}
export function lowerPrices(text, policy = choice) {
  return text.replace(
    /(?:\.\.\.)?\$price\("(family|cost)", "(decision|entries)"\)[,;]/g,
    (_, output, field) => emit(output === "family", policy)[field]
  );
}
