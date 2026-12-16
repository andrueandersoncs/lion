// GF.NESTING. Occurrences are positions, even for repeated equal operands.
import invariant from "node:assert/strict";
import { specification } from "../match/census.mjs";

const operators = new Set([
  "and",
  "or",
  "implies",
  "if",
  "not",
  "=",
  "!=",
  "instanceof",
  "in-op",
  "boolean/and",
  "boolean/or",
  "boolean/not",
  "boolean/xor",
  "boolean/equals?",
  "value/equals?",
  ...["number", "string"].flatMap((type) =>
    [
      "equals?",
      "lessThan",
      "lessThanOrEqualTo",
      "greaterThan",
      "greaterThanOrEqualTo",
    ].map((name) => `${type}/${name}`)
  ),
]);
const defaults = new Set(["array/at", "array/find", "object/get"]);

// Visit order determines both the first occurrence of a region and the order
// within it. A connected region can continue after visiting a nested hole.
function partition(terms, strict) {
  const counts = {};
  let held = 0;
  const labels = [];
  const expression = [],
    statement = [],
    body = [];
  function hold(name, n = 1) {
    counts[name] = (counts[name] ?? 0) + n;
    held += n;
  }
  function visit(x, scope, line = [], group = []) {
    if (!x || typeof x !== "object") {
      return;
    }
    if (!Array.isArray(x)) {
      for (const value of Object.values(x)) {
        visit(value, scope, line);
      }
      return;
    }
    const [head, ...args] = x;
    if (head === "quote") {
      return;
    }
    if (head === "cond" || head === "begin") {
      if (head === "cond") {
        hold("cond cases", args.length - 1);
      }
      for (const part of head === "cond" ? args.flat() : args) {
        visit(part, scope);
      }
      return;
    }
    if (head === "lambda" || head === "forall" || head === "exists") {
      if (head !== "lambda") {
        hold(head);
      }
      visit(args[1], scope, line);
      return;
    }
    const fallback = defaults.has(head) && args.length === 3;
    const fixed = strict && head === "if";
    const eligible = !fixed && (operators.has(head) || fallback);
    if (fixed) {
      hold(head);
    } else if (eligible) {
      const name = fallback ? `${head} fallback` : head;
      counts[name] = (counts[name] ?? 0) + 1;
      for (const [words, word] of [
        [expression, group],
        [statement, line],
        [body, scope],
      ]) {
        if (!word.length) {
          words.push(word);
        }
        word.push(labels.length);
      }
      labels.push(`lion:${name}`);
    }
    for (const arg of args) {
      visit(arg, scope, line, eligible ? group : undefined);
    }
  }
  for (const term of terms) {
    visit(term, []);
  }
  const words = (groups) => {
    invariant.deepEqual(
      groups.flat().sort((a, b) => a - b),
      [...labels.keys()]
    );
    return groups.map((g) => {
      invariant.ok(g.every((i, k) => k === 0 || g[k - 1] < i));
      return g.map((i) => labels[i]);
    });
  };
  return {
    expression: words(expression),
    statement: words(statement),
    body: words(body),
    held,
    counts,
  };
}

export function regions(files, strict) {
  const terms = Object.values(files).flatMap((text) => {
    const s = JSON.parse(text);
    return [
      ...s.functions.map((f) => f.body),
      ...(s.constants ?? []).map((c) => c.value),
    ];
  });
  return partition(terms, strict);
}

// Fence the full result with the earlier independent grammar and census.
export function audit(files, result) {
  const { functions, constants, specs } = specification(files);
  invariant.deepEqual([functions.bodies, constants.bodies], [488, 42]);
  invariant.deepEqual(result.counts, { ...specs.control, ...specs.relation });
  const expected = { ...result.counts };
  const fixed = ["cond cases", "exists", "forall"];
  // The frozen 52 files contain no if choice, in either counting regime.
  invariant.equal(expected.if, undefined);
  let held = 0;
  for (const name of fixed) {
    held += expected[name] ?? 0;
    delete expected[name];
  }
  invariant.equal(result.held, held);
  const labels = Object.entries(expected)
    .flatMap(([name, n]) => new Array(n).fill(`lion:${name}`))
    .sort();
  invariant.equal(labels.length + held, specs.total);
  for (const groups of [result.expression, result.statement, result.body]) {
    invariant.ok(groups.every((word) => word.length > 0));
    invariant.deepEqual(groups.flat().sort(), labels);
  }
  return true;
}
