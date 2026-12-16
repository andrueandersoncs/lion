import invariant from "node:assert/strict";

const ordinary = new Set(["number", "boolean"]);
const safe = (x) => Number.isSafeInteger(x) && !Object.is(x, -0);
const names = new Map(
  Object.entries({
    "number/lessThan": "lt",
    "number/lessThanOrEqualTo": "le",
    "number/greaterThan": "gt",
    "number/greaterThanOrEqualTo": "ge",
    "number/min": "min",
    "number/max": "max",
    "=": "eq",
    "value/equals?": "eq",
    and: "and",
    or: "or",
    not: "not",
  })
);

// Decode only closed, first-order definitions. Inspect every arm.
export function source(f) {
  const { params, returns, body } = f;
  if (
    !(ordinary.has(returns) && Array.isArray(params)) ||
    params.some(
      ([k, t]) => !(ordinary.has(t) && /^[A-Za-z_][a-zA-Z0-9_]*$/.test(k))
    )
  ) {
    return null;
  }
  const vars = params.map(([k]) => k);
  if (vars.length !== new Set(vars).size) {
    return null;
  }
  function lower(x) {
    if (typeof x === "boolean" || safe(x)) {
      return x;
    }
    if (typeof x === "string" && vars.includes(x)) {
      return ["var", vars.indexOf(x)];
    }
    if (!Array.isArray(x)) {
      throw new RangeError("Unrecognized value");
    }
    const [op, ...xs] = x;
    if (
      op === "cond" &&
      xs.every((a) => Array.isArray(a) && a.length === 2) &&
      xs.at(-1)?.[0] === "else" &&
      !vars.includes("else")
    ) {
      return xs
        .slice(0, -1)
        .reduceRight(
          (r, [p, v]) => ["if", lower(p), lower(v), r],
          lower(xs.at(-1)[1])
        );
    }
    if (!names.has(op)) {
      throw new RangeError("Unrecognized call");
    }
    return [names.get(op), ...xs.map(lower)];
  }
  try {
    const term = { params, returns, expr: lower(body) };
    return constants(term) ? term : null;
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }
    throw error;
  }
}

// Type both readers' outputs again and gather every literal, even inside
// an unselected arm. Parameter positions never count as numeric constants.
export function constants({ params, returns, expr }) {
  const found = new Set();
  function type(x) {
    if (safe(x)) {
      found.add(x);
      return "number";
    }
    if (typeof x === "boolean") {
      return "boolean";
    }
    if (!Array.isArray(x)) {
      return null;
    }
    const [op, ...args] = x;
    if (op === "var" && args.length === 1 && safe(args[0])) {
      return params[args[0]]?.[1] ?? null;
    }
    const ts = args.map(type),
      [a, b, c] = ts;
    if (!ts.every((t) => ordinary.has(t))) {
      return null;
    }
    if (op === "if" && a === "boolean" && args.length === 3 && b === c) {
      return b;
    }
    if (op === "not" && a === "boolean" && args.length === 1) {
      return a;
    }
    if (
      (op === "and" || op === "or") &&
      args.length &&
      ts.every((t) => t === "boolean")
    ) {
      return "boolean";
    }
    if (ts.length !== 2 || a !== b) {
      return null;
    }
    if (op === "eq" || op === "ne") {
      return "boolean";
    }
    if (a !== "number") {
      return null;
    }
    if (op === "min" || op === "max") {
      return "number";
    }
    return ["le", "ge", "lt", "gt"].includes(op) ? "boolean" : null;
  }
  return ordinary.has(returns) &&
    params.every(([, t]) => ordinary.has(t)) &&
    type(expr) === returns
    ? [...found].sort((a, b) => a - b)
    : null;
}
const binary = {
  lt: (a, b) => a < b,
  le: (a, b) => a <= b,
  gt: (a, b) => a > b,
  ge: (a, b) => a >= b,
  eq: (a, b) => a === b,
  ne: (a, b) => a !== b,
  min: Math.min,
  max: Math.max,
};
export function evaluate(t, args) {
  const run = (x) => {
    if (!Array.isArray(x)) {
      return x;
    }
    const [op, a, b, c] = x;
    switch (op) {
      case "var":
        return args[a];
      case "if":
        return run(a) ? run(b) : run(c);
      case "not":
        return !run(a);
      case "and":
        return x.slice(1).every(run);
      case "or":
        return x.slice(1).some(run);
      default:
        return binary[op](run(a), run(b));
    }
  };
  return run(t.expr);
}

export function key(args, pins) {
  const all = [...args.filter((x) => typeof x === "number"), ...pins];
  const values = [...new Set(all)].sort((a, b) => a - b);
  return JSON.stringify([
    args.filter((x) => typeof x === "boolean"),
    all.map((x) => values.indexOf(x)),
  ]);
}

// Independently count realizable orders. Choose how many distinct new
// positions are occupied in each gap, then count words using every new
// rank and any of the already named constants.
export function size(types, pins) {
  const n = types.filter((t) => t === "number").length;
  let ways = new Array(n + 1).fill(0n);
  ways[0] = 1n;
  let prior = BigInt(Number.MIN_SAFE_INTEGER) - 1n;
  for (const end of [
    ...pins.map(BigInt),
    BigInt(Number.MAX_SAFE_INTEGER) + 1n,
  ]) {
    const capacity = end - prior - 1n;
    invariant.ok(capacity >= 0n);
    ways = ways.map((_, j) =>
      ways
        .slice(j > capacity ? j - Number(capacity) : 0, j + 1)
        .reduce((a, b) => a + b)
    );
    prior = end;
  }
  // For k designated ranks, a word can omit one designated rank on
  // its prefix only if its final letter supplies that rank.
  let words = new Array(n + 1).fill(0n);
  words[0] = 1n;
  for (let i = 0; i < n; i++) {
    words = words.map(
      (value, k) =>
        BigInt(pins.length + k) * value + BigInt(k) * (words[k - 1] ?? 0n)
    );
  }
  return (
    ways.reduce((s, v, i) => s + v * words[i], 0n) *
    2n ** BigInt(types.length - n)
  );
}
