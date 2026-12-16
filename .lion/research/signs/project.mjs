import {
  add,
  deny,
  eq,
  flip,
  labels,
  lines,
  members,
  needsNegation,
  orient,
  permitted,
  pos,
  strict,
  weak,
} from "./law.mjs";

// Fixed target vocabularies and field orders. The declaration says which
// comparisons a user can request. It does not say how to negate, combine
// or check them. There is no separate public number/disequal operator.
export const api = {
  '"equals?"': eq,
  lessThan: flip(pos),
  greaterThan: pos,
  lessThanOrEqualTo: flip(weak),
  greaterThanOrEqualTo: weak,
};
const publicNames = Object.keys(api);
const quote = (x) => JSON.stringify(x);
const host = (m) => (m === eq ? "===" : m === deny(eq) ? "!==" : labels[m]);
const equal = (s, m) => ["value/equals?", s, labels[m]];
const exit = (x) => ["else", x];
const lex = members.toSorted((a, b) => (labels[a] < labels[b] ? -1 : 1));
const directions = members.filter(needsNegation);
const orders = [...directions, ...directions.map(flip)];
const algebraic = [...lines].sort((a, b) =>
  a === b ? 0 : add(a, b) === a ? -1 : 1
);
const condition = (ms, row, other) => ["cond", ...ms.map(row), exit(other)];
const test = (m, v, same = "value/equals?") => {
  if (m === eq) {
    return [same, v, 0];
  }
  if (m === deny(eq)) {
    return ["not", [same, v, 0]];
  }
  return [`number/${publicNames.find((k) => api[k] === m)}`, v, 0];
};

// One source for the comparison used by a ground literal and the
// comparison that refutes it in either of the two certificate languages.
function falsify(key, value, order, checked) {
  const row = (m) => [equal(key, m), test(deny(m), value, "=")];
  if (checked) {
    return condition(order, row, false);
  }
  return condition(order.slice(0, -1), row, row(order.at(-1))[1]);
}
function orientRows(make) {
  return directions
    .map(
      (m) => `if (op === ${quote(labels[m])}) {
  return ${make(quote(labels[orient(m)]))};
}`
    )
    .join("\n");
}
export function forms(names = api) {
  const lo = labels[weak],
    hi = labels[strict];
  const q = quote;
  const signTest = (m) => `return sign ${host(m)} 0;`;
  const map = (emit) =>
    lex.map((m) => `${q(labels[m])}: ${emit(m)},`).join("\n");
  const priority = algebraic.filter((m) => m !== eq);
  const any = (m) => ["or", equal("a", m), equal("b", m)];
  const shift = (val) => [
    "cond",
    [equal("relation", strict), ["number/subtract", val, 1]],
    exit(val),
  ];
  return {
    Numeric: Object.entries(names)
      .map(([name, m]) => `${name}: compare((order) => order ${host(m)} 0)`)
      .join(",\n"),
    Symbolic: publicNames
      .filter((k) => api[k] !== eq)
      .sort()
      .map((k) => `"number/${k}": numCmpOp(${q(labels[names[k]])})`)
      .join(",\n"),
    Canonical: map(
      (m) =>
        `{ linear: ${needsNegation(m) ? "negLin" : "lin"}, relation: ${q(labels[orient(m)])} }`
    ),
    Opposite: map((m) => q(labels[deny(m)])),
    NegateSquare: directions
      .map((m) => `op === ${q(labels[flip(m)])}`)
      .join(" || "),
    Polynomial: orientRows((r) => `{ linear: minus(c, v), relation: ${r} }`),
    Symbol: orientRows(
      (r) => `atom({ linear: times(sym.linear, negate(ONE)), relation: ${r} })`
    ),
    Solver:
      "switch (relation) {\n  " +
      [...lines]
        .reverse()
        .map((m) => `case ${q(labels[m])}:\n    ${signTest(m)}`)
        .concat(`default:\n    ${signTest(deny(eq))}`)
        .join("\n  ") +
      "\n}",
    Eliminate: `l.relation === ${q(hi)} || u.relation === ${q(hi)} ? ${q(labels[add(strict, weak)])} : ${q(labels[add(weak, weak)])}`,
    Shift: `c.relation === ${q(hi)} ? value - 1n : value`,
    Close: `line.relation === ${q(hi)} ? ${q(lo)} : line.relation`,
    Reverse: condition(
      orders,
      (m) => [equal("op", m), labels[flip(m)]],
      labels[eq]
    ),
    Compare: condition(
      [eq, deny(eq), ...directions.map(flip), directions[0]],
      (m) => [equal("op", m), test(m, "cmp")],
      test(directions[1], "cmp")
    ),
    FalseLine: falsify("relation", "constant", [...lines].reverse(), false),
    FalseWire: falsify("rel", "cVal", algebraic, true),
    Legal: [
      "or",
      equal(
        "relation",
        lines.find((m) => permitted(m) === 7)
      ),
      test(permitted(weak), "multiplier"),
    ],
    Combine: condition(priority, (m) => [any(m), labels[m]], labels[eq]),
    Adjust: shift("constant"),
  };
}
export function render(form, pad) {
  if (typeof form === "string") {
    return form.replaceAll("\n", `\n${pad}`);
  }
  return JSON.stringify(form, null, 2).replaceAll("\n", `\n${pad}`);
}

export function projector(names) {
  const table = forms(names);
  return (text) =>
    text.replace(/("?)\$signOf([A-Za-z]+)\1/g, (marker, quoted, name, at) => {
      const x = table[name];
      if (!Object.hasOwn(table, name) || Array.isArray(x) !== Boolean(quoted)) {
        throw new TypeError(marker);
      }
      const pad = text
        .slice(text.lastIndexOf("\n", at - 1) + 1, at)
        .match(/^ */)[0];
      return name === "FalseWire"
        ? x
            .slice(1)
            .map((row) => render(row, pad))
            .join(`,\n${pad}`)
        : render(x, pad);
    });
}
