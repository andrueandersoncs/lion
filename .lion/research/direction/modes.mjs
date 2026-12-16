// [head, how to produce the left argument, how to produce the right].
// The other argument supplies the source. Null means there is no such mode.
export const modes = [
  ["=", "match", "match"],
  ["in", "each", null],
  ["schema/fits?", "list", "pattern"],
];

export function pairs([, left, right]) {
  const result = [];
  for (const i of right === "pattern" ? [1, 0] : [0, 1]) {
    const role = i ? right : left;
    if (role !== null) {
      result.push([i, 1 - i, role === "pattern"]);
    }
  }
  return result;
}

export function ready(rule, { known, free, allow }) {
  if (known(0) && known(1)) {
    return true;
  }
  return pairs(rule).some(
    ([target, source, pattern]) =>
      known(source) &&
      free(target, pattern) &&
      (rule[target + 1] !== "list" || allow)
  );
}

// Evaluation order is extra information. The two-way matcher captures
// both known probes once. Enumeration guards only the listing direction.
export function schedule([, left, right]) {
  const fromLeft = ["known", 0],
    fromRight = ["known", 1];
  const writeLeft = ["free", 0, false],
    writeRight = ["free", 1, right === "pattern"];
  if (!right) {
    return ["and", fromRight, ["or", writeLeft, fromLeft]];
  }
  if (left === right) {
    return [
      "let",
      fromLeft,
      fromRight,
      [
        "and",
        ["or", "left", writeLeft],
        ["or", "right", writeRight],
        ["or", "left", "right"],
      ],
    ];
  }
  return [
    "if",
    fromLeft,
    ["or", writeRight, fromRight],
    ["and", writeLeft, fromRight, "allow"],
  ];
}

export function execute(plan, inputs) {
  function go(x, env) {
    if (typeof x === "string") {
      return env[x];
    }
    const [op, a, b, c] = x;
    const child = (t) => go(t, env);
    switch (op) {
      case "if":
        return child(a) ? child(b) : child(c);
      case "let":
        return go(c, { ...env, left: child(a), right: child(b) });
      case "or":
        return x.slice(1).some(child);
      case "and":
        return x.slice(1).every(child);
      case "known":
        return inputs.known(a);
      case "free":
        return inputs.free(a, b);
      default:
        throw new TypeError("Unknown probe");
    }
  }
  return go(plan, inputs);
}
