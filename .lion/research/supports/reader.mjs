import { createHash } from "node:crypto";
import ts from "typescript";
import { holds, product, sum } from "../conflict/language.mjs";

// L and H are the two child prices. P charges the selected edit.
// Feasible alternatives come from the binary decision, independently
// of the optimizer and of its scalar projection.
const obligations = { low: [[0]], high: [[1, 2]] };
const legal = sum([...obligations.low, ...obligations.high]);
const covers = (a, b) => a.every((edge) => holds(b, edge));
const same = (a, b) => covers(a, b) && covers(b, a);
const need = (p, reason) => {
  if (!p) {
    throw new TypeError(reason);
  }
};
const bare = (e) => (ts.isParenthesizedExpression(e) ? bare(e.expression) : e);
const leaf = (t, s) => ts.isIdentifier(t) && t.getText() === s;
const member = (t, x, y) =>
  ts.isPropertyAccessExpression(t) &&
  !t.questionDotToken &&
  leaf(bare(t.expression), x) &&
  leaf(t.name, y);

// Fail closed outside the supported expression language. Track the full
// read order even when a support vanishes under absorption.
function evaluate(node, rich, trace) {
  const t = bare(node);
  const go = (x) => evaluate(x, rich, trace);
  if (leaf(t, "price")) {
    return [[2]];
  }
  if (rich && member(t, "low", "cost")) {
    return [[0]];
  }
  if (rich && member(t, "high", "cost")) {
    return [[1]];
  }
  if (
    ts.isBinaryExpression(t) &&
    t.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const a = go(t.left),
      b = go(t.right);
    need(
      !a.some((x) => b.some((y) => x.some((i) => y.includes(i)))),
      "repeated charge"
    );
    return product([a, b]);
  }
  if (ts.isCallExpression(t) && !t.questionDotToken && !t.typeArguments) {
    if (member(bare(t.expression), "Math", "min") && t.arguments.length === 2) {
      return sum(t.arguments.flatMap(go));
    }
    if (
      !rich &&
      leaf(bare(t.expression), "visit") &&
      t.arguments.length === 1
    ) {
      const v = bare(t.arguments[0]);
      need(leaf(v, "l") || leaf(v, "h"), "unknown successor");
      const bit = Number(leaf(v, "h"));
      trace.push(bit);
      return [[bit]];
    }
  }
  throw new TypeError("outside supported language");
}

function local(e, rich, target) {
  const order = [];
  const value = evaluate(e, rich, order);
  need(same(value, target), "different price");
  need(
    rich
      ? order.length === 0
      : order.length === 2 && order[0] === 0 && order[1] === 1,
    "different read sequence"
  );
  return { value, order };
}

// Only the elementary cost expressions are open for interpretation.
// The rest of each module, including every cache, branch tag and tie
// predicate, is pinned to its existing parsed structure. Source positions
// and comments are outside this local check and covered by package identity.
const context = {
  cheapest: "561e5ee4e9010abe7d00efaa94ca9f6a80a81d226980efc629dfbc07627d6ec5",
  lowerBound:
    "ec4a24ddc063830c0e3a6fc3da9573ab1db9f20f92c255a21c29abccf5b5ccff",
};
export function inspect(text, rich) {
  const root = ts.createSourceFile(
    "input.ts",
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  need(!root.parseDiagnostics.length, "invalid input");
  const name = rich ? "cheapest" : "lowerBound";
  const fn = root.statements.find(
    (s) => ts.isFunctionDeclaration(s) && s.name && leaf(s.name, name)
  );
  need(fn?.body, "missing reader");
  const holes = new Map(),
    prices = {};
  const check = (key, e, target) => {
    need(e && !Object.hasOwn(prices, key), "ambiguous calculation");
    prices[key] = local(e, rich, target);
    holes.set(e, key);
  };
  const walk = (n) => {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      if (leaf(n.name, rich ? "cost" : "value")) {
        check("best", n.initializer, legal);
      }
      if (rich && leaf(n.name, "root")) {
        const call = bare(n.initializer);
        need(
          ts.isCallExpression(call) && call.arguments.length === 3,
          "missing decision"
        );
        for (const [i, k] of ["low", "high"].entries()) {
          const arm = bare(call.arguments[1 + i]);
          need(ts.isConditionalExpression(arm), "missing winner");
          const test = bare(arm.condition);
          need(
            ts.isBinaryExpression(test) &&
              test.operatorToken.kind ===
                ts.SyntaxKind.EqualsEqualsEqualsToken &&
              leaf(bare(test.left), "cost"),
            "changed tie policy"
          );
          check(k, test.right, obligations[k]);
        }
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(fn.body);
  need(holes.size === (rich ? 3 : 1), "missing obligation");
  function structure(n) {
    if (holes.has(n)) {
      return ["arithmetic", holes.get(n)];
    }
    if (ts.isParenthesizedExpression(n)) {
      return structure(n.expression);
    }
    const parts = n.getChildren(root);
    return [n.kind, parts.length ? parts.map(structure) : n.getText(root)];
  }
  const hash = createHash("sha256")
    .update(JSON.stringify(structure(root)))
    .digest("hex");
  need(hash === context[name], `changed context ${name} ${hash}`);
  return prices;
}
export function certify(files) {
  return [
    inspect(files["src/modules/planning/optimize.ts"], true),
    inspect(files["src/modules/planning/check-cuts.ts"], false),
  ];
}
