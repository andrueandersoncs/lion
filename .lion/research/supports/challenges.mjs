// Expected outcomes come from the price, traversal and witness obligations.
// Operate on complete modules. No dependency on the reader under test.
import invariant from "node:assert/strict";
import { checker, optimizer, variants } from "../optima/compile.mjs";

export function challenges() {
  const versions = variants();
  const { original } = versions;
  const tests = Object.entries(versions).map(([id, files]) => ({
    id,
    files,
    expected: id === "original",
    reason:
      id === "original"
        ? "Unchanged two implementations"
        : `Prefer any feasible low alternative in ${id}`,
  }));
  function change(path, id, from, to, reason, expected = false) {
    const file = original[path];
    const start = file.indexOf(
      path === optimizer ? "function cheapest(" : "function lowerBound("
    );
    const end = file.indexOf("\n}", start);
    invariant.ok(start >= 0 && end > start, id);
    const region = file.slice(start, end);
    invariant.equal(region.split(from).length, 2, id);
    const replacement = region.replace(from, () => to);
    invariant.notEqual(region, replacement, id);
    const files = {
      ...original,
      [path]: file.slice(0, start) + replacement + file.slice(end),
    };
    tests.push({ id, files, expected, reason });
  }
  const family = (...args) => change(optimizer, ...args);
  const scalar = (...args) => change(checker, ...args);
  const best = "Math.min(low.cost, high.cost + price)";
  const bound = "Math.min(visit(l), price + visit(h))";

  family(
    "benign-add",
    best,
    "Math.min(low.cost, price + high.cost)",
    "Commute a sum of two local numbers",
    true
  );
  family(
    "benign-min",
    best,
    "Math.min(high.cost + price, low.cost)",
    "Commute min after both child calls",
    true
  );
  family(
    "benign-predicate",
    "cost === high.cost + price",
    "cost === price + high.cost",
    "Commute the pure charge in a tie test",
    true
  );
  family(
    "benign-parens",
    best,
    "(Math.min((low.cost), ((high.cost) + (price))))",
    "Redundant parentheses",
    true
  );
  scalar(
    "benign-scalar",
    bound,
    "Math.min(visit(l), visit(h) + price)",
    "Move an immutable local read past its operand, preserving visit order",
    true
  );
  scalar(
    "benign-layout",
    bound,
    "Math.min(\n  visit(l) ,\n  price  +  visit(h)\n)",
    "Whitespace alone",
    true
  );
  scalar(
    "benign-group",
    bound,
    "Math.min((visit(l)), (price + (visit(h))))",
    "Group already grouped subexpressions",
    true
  );

  family(
    "false-free",
    "[0, { root: 0, cost: Number.POSITIVE_INFINITY }]",
    "[0, { root: 0, cost: 0 }]",
    "Give the impossible terminal a finite price"
  );
  family(
    "true-paid",
    "[1, { root: 1, cost: 0 }]",
    "[1, { root: 1, cost: 1 }]",
    "Charge for success at a leaf"
  );
  family(
    "true-lost",
    "[1, { root: 1, cost: 0 }]",
    "[1, { root: 0, cost: 0 }]",
    "Preserve the terminal price but drop its witness"
  );
  family(
    "false-suffix",
    "return { root: 0, cost: Number.POSITIVE_INFINITY }",
    "return { root: 0, cost: 0 }",
    "Misprice an impossible suffix outside the cache"
  );
  scalar(
    "scalar-false",
    "[0, Number.POSITIVE_INFINITY]",
    "[0, 0]",
    "Give an impossible leaf a zero lower bound"
  );
  scalar(
    "scalar-true",
    "[1, 0]",
    "[1, Number.POSITIVE_INFINITY]",
    "Make a successful leaf unreachable"
  );
  for (const [path, tag] of [
    [optimizer, "family"],
    [checker, "scalar"],
  ]) {
    change(
      path,
      `${tag}-cost-index`,
      "const price = costs[i]",
      "const price = costs[0]",
      "Substitute the first price for the current one"
    );
    change(
      path,
      `${tag}-bits`,
      "[i, l, h] = d.read(x)",
      "[i, h, l] = d.read(x)",
      "Reverse the child bindings while keeping the formula intact"
    );
  }
  family(
    "double-charge",
    best,
    "Math.min(low.cost, high.cost + price + price)",
    "A repeated charge has the same Boolean support"
  );
  scalar(
    "double-scalar",
    bound,
    "Math.min(visit(l), price + price + visit(h))",
    "Double charge without a repeated child call"
  );
  family(
    "discard-price",
    best,
    "Math.min(low.cost, high.cost)",
    "Make the action free"
  );
  scalar(
    "discard-scalar",
    bound,
    "Math.min(visit(l), visit(h))",
    "Drop the action cost"
  );
  family(
    "displace-price",
    best,
    "Math.min(low.cost + price, high.cost)",
    "Charge when declining an action"
  );
  scalar(
    "displace-scalar",
    bound,
    "Math.min(visit(l) + price, visit(h))",
    "Assign the cost to the opposite child"
  );
  family(
    "max-price",
    best,
    "Math.max(low.cost, high.cost + price)",
    "Prefer a more expensive completion"
  );
  scalar(
    "max-scalar",
    bound,
    "Math.max(visit(l), price + visit(h))",
    "Return an upper price"
  );
  family(
    "discard-action",
    best,
    "low.cost",
    "Omit every completion taking the action"
  );
  scalar(
    "discard-low",
    bound,
    "price + visit(h)",
    "Force the action even when it is optional"
  );
  family(
    "wrong-child",
    "suffix(h, i + 1)",
    "suffix(l, i + 1)",
    "Retain two distinct variable names for the same child"
  );
  scalar(
    "repeat-child",
    bound,
    "Math.min(visit(l), price + visit(l))",
    "Evaluate the low child twice"
  );
  scalar(
    "reverse-visits",
    bound,
    "Math.min(price + visit(h), visit(l))",
    "Preserve the mathematical minimum but reverse traversal"
  );
  family(
    "skip-successor",
    "suffix(h, i + 1)",
    "suffix(h, i + 2)",
    "Leave the next skipped bit unconstrained"
  );

  family(
    "tie-low",
    "cost === low.cost",
    "cost === low.cost && cost < high.cost + price",
    "Drop low only at a tie"
  );
  family(
    "tie-high",
    "cost === high.cost + price",
    "cost === high.cost + price && cost < low.cost",
    "Drop high only at a tie"
  );
  family(
    "tie-price",
    "cost === high.cost + price",
    "cost === high.cost",
    "Compare against an unpaid child"
  );
  family(
    "predicate",
    "cost === low.cost",
    "cost <= low.cost",
    "Include a strictly losing low child"
  );
  family(
    "wrong-root",
    "? high.root : 0",
    "? low.root : 0",
    "Select a different residual child at the same price"
  );
  family(
    "wrong-fallback",
    "? low.root : 0",
    "? low.root : 1",
    "Offer a successful low branch even when it loses"
  );
  family(
    "target-bit",
    "const root = d.branch(\n      i,",
    "const root = d.branch(\n      i + 1,",
    "Branch on the next bit"
  );
  family(
    "skipped-high",
    "d.branch(i, result, 0)",
    "d.branch(i, 0, result)",
    "Require a skipped edit"
  );
  family(
    "suffix-work",
    "d.tick();",
    "d.tick(); d.tick();",
    "Change the public debit without changing the answer"
  );
  family(
    "cache-key",
    "cache.set(x, answer)",
    "cache.set(l, answer)",
    "Clobber another cached family"
  );
  family(
    "cache-result",
    "const answer = { root, cost }",
    "const answer = { root, cost: low.cost }",
    "Discard the computed minimum when storing the answer"
  );
  family(
    "entry",
    "suffix(id, 0).root",
    "suffix(id, 1).root",
    "Skip the leading zero obligation"
  );
  scalar(
    "scalar-cache-read",
    "dist.get(x)",
    "dist.get(1)",
    "Always read a terminal"
  );
  scalar(
    "scalar-cache-write",
    "dist.set(x, value)",
    "dist.set(x, value + price)",
    "Return the correct price only on the first visit"
  );
  scalar(
    "scalar-cache-hit",
    "return cached;",
    "return cached + 1;",
    "Corrupt the memoized price on retrieval"
  );
  scalar(
    "scalar-entry",
    "return visit(root)",
    "return visit(1)",
    "Discard the actual root"
  );
  invariant.equal(new Set(tests.map((t) => t.id)).size, tests.length);
  return tests;
}
