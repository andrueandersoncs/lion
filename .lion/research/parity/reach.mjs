// GF.REACH. This is a screen for opportunities. Renaming a value is only
// shape matching. Even identical predicates may be evaluated at different times.
import invariant from "node:assert/strict";
import { stdlib } from "@lionlang/core/modules";
import { SPECIAL_FORM_NAMES } from "@lionlang/core/schemas";
import ts from "typescript";
import { contents } from "./build.mjs";
import { costs, syntax, testFile } from "./cost.mjs";

const api = new Set([...SPECIAL_FORM_NAMES, ...Object.keys(stdlib)]);
const solver = new Set(
  "symbolic symbols fit induction smt solver proof bmc ltl temporal obligation-ir certificate sat euf polynomial"
    .split(" ")
    .map((f) => `logic/${f}.ts`)
);
const reserved = new Set([
  "undefined",
  "null",
  "NaN",
  "Infinity",
  "Object",
  "Array",
  "Number",
  "Boolean",
  "Math",
  "String",
  "JSON",
  "Symbol",
  "Effect",
  "Error",
  "Set",
  "Map",
  "BigInt",
]);
const shortcuts = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

function decision(n) {
  if (ts.isIfStatement(n)) {
    return [n.expression, n.thenStatement, n.elseStatement];
  }
  if (ts.isConditionalExpression(n)) {
    return [n.condition, n.whenTrue, n.whenFalse];
  }
  if (ts.isCaseClause(n)) {
    return [n.expression, ...n.statements];
  }
  if (shortcuts.has(n.kind)) {
    return [n.parent.left, n.parent.right];
  }
  if (n.kind === ts.SyntaxKind.QuestionDotToken) {
    return [n.parent.expression, n.parent];
  }
  return [];
}
function keepName(node) {
  const p = node.parent;
  return (
    reserved.has(node.text) ||
    p.name === node ||
    (p.expression === node &&
      (ts.isCallExpression(p) || ts.isNewExpression(p))) ||
    (ts.isBinaryExpression(p) &&
      p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
      p.right === node)
  );
}
// Retain operators, literals, property names, call targets and repeated uses.
// Do not assume that all encounters with the same identifier have the same binding.
function shape(nodes) {
  const names = new Map(),
    parts = [];
  let named = false;
  function visit(n) {
    if (ts.isIdentifier(n)) {
      if (keepName(n)) {
        parts.push(["id", n.text]);
      } else {
        if (!names.has(n.text)) {
          names.set(n.text, names.size);
        }
        parts.push(names.get(n.text));
      }
    } else {
      const children = n.getChildren();
      if (children.length) {
        parts.push(n.kind);
        for (const child of children) {
          visit(child);
        }
        parts.push(-1);
      } else {
        if (ts.isStringLiteral(n) && api.has(n.text)) {
          named = true;
        }
        parts.push([n.kind, n.getText()]);
      }
    }
  }
  for (const node of nodes) {
    if (node) {
      visit(node);
    }
    parts.push(null);
  }
  return { named, key: JSON.stringify(parts) };
}
const excess = (groups) =>
  [...groups.values()].reduce((n, x) => n + x.length - 1, 0);
const add = (map, k, v) => {
  if (!map.has(k)) {
    map.set(k, []);
  }
  map.get(k).push(v);
};
export function measure() {
  const tests = new Map(),
    actions = new Map(),
    kinds = {};
  let sites = 0,
    named = 0,
    domain = 0,
    classified = 0;
  for (const [file, data] of contents("packages/core/src")) {
    if (testFile.test(file) || !file.endsWith(".ts")) {
      continue;
    }
    const src = ts.createSourceFile(
      file,
      data.toString(),
      ts.ScriptTarget.Latest,
      true
    );
    function walk(n) {
      if (syntax.has(n.kind)) {
        sites++;
        if (solver.has(file)) {
          domain++;
        }
        const type = ts.SyntaxKind[n.kind];
        kinds[type] = (kinds[type] ?? 0) + 1;
        const nodes = decision(n);
        if (nodes[0]) {
          classified++;
          const test = shape([nodes[0]]);
          const whole = shape(nodes);
          if (test.named) {
            named++;
          }
          const id = {
            file,
            line: src.getLineAndCharacterOfPosition(n.getStart()).line + 1,
          };
          add(tests, n.kind + test.key, id);
          add(actions, n.kind + whole.key, id);
        }
      }
      ts.forEachChild(n, walk);
    }
    walk(src);
  }
  invariant.equal(sites, costs().residual.branches);
  const largest = [...tests.values()].sort((a, b) => b.length - a.length)[0];
  const closed = [...actions.values()].sort((a, b) => b.length - a.length)[0];
  return {
    sites,
    classified,
    kinds,
    domain,
    named,
    tests: excess(tests),
    actions: excess(actions),
    largest: largest.length,
    first: largest[0],
    repeated: closed.length,
    witness: closed[0],
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(measure()));
}
