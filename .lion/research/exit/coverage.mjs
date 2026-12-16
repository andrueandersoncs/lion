// Upper bounds in the specified grammar. Crediting every control in the
// predicate and the result for free is deliberately optimistic.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import ts from "typescript";
import { contents } from "../parity/build.mjs";
import { syntax, testFile } from "../parity/cost.mjs";

const fixed = new Set([
  "void",
  "null",
  "undefined",
  "true",
  "false",
  "0",
  "1",
  "-1",
  '""',
  "''",
  "[]",
  "{}",
  "continue",
  "break",
]);
function immediate(body) {
  const out = ts.isBlock(body)
    ? body.statements.length === 1
      ? body.statements[0]
      : undefined
    : body;
  if (!out) {
    return;
  }
  if (ts.isReturnStatement(out)) {
    const result = out.expression?.getText() ?? "void";
    return [out, fixed.has(result) ? result : "returnExpr"];
  }
  if (ts.isContinueStatement(out)) {
    return [out, out.label ? "namedContinue" : "continue"];
  }
  if (ts.isBreakStatement(out)) {
    return [out, out.label ? "namedBreak" : "break"];
  }
  if (ts.isThrowStatement(out)) {
    return [out, "throw"];
  }
}

function aggregate() {
  return {
    outer: new Set(),
    guard: new Set(),
    result: new Set(),
  };
}
function add(set, tree) {
  if (syntax.has(tree.kind)) {
    set.add(tree);
  }
  ts.forEachChild(tree, (n) => add(set, n));
}
function include(target, node, action) {
  target.outer.add(node);
  add(target.guard, node.expression);
  add(target.result, action);
}
function counts(target, all) {
  const union = new Set([...target.outer, ...target.guard, ...target.result]);
  for (const node of union) {
    invariant.ok(all.has(node));
  }
  const optional = [...union].filter(
    (x) => x.kind === ts.SyntaxKind.QuestionDotToken
  ).length;
  return {
    outer: target.outer.size,
    guard: target.guard.size,
    result: target.result.size,
    optional,
    union: union.size,
    overlap:
      target.outer.size + target.guard.size + target.result.size - union.size,
  };
}
export function inspect(files) {
  const labels = {},
    full = aggregate(),
    closed = aggregate();
  const all = new Set(),
    tests = new Map();
  const hist = [];
  for (const [path, raw] of files) {
    const tree = ts.createSourceFile(path, raw, ts.ScriptTarget.Latest, true);
    invariant.equal(tree.parseDiagnostics.length, 0, path);
    add(all, tree);
    function visit(node) {
      if (ts.isIfStatement(node)) {
        const exit = immediate(node.thenStatement);
        if (exit) {
          const [action, tag] = exit;
          include(full, node, action);
          labels[tag] = (labels[tag] ?? 0) + 1;
          if (fixed.has(tag)) {
            include(closed, node, action);
            const p = node.expression.getText();
            if (!tests.has(p)) {
              tests.set(p, new Set());
            }
            tests.get(p).add(tag === "''" ? '""' : tag);
          }
          hist.push([
            path,
            node.getStart(),
            tag,
            node.expression.getText(),
            action.getText(),
          ]);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  const conflict = [...tests.entries()].filter(([, values]) => values.size > 1);
  return {
    files: files.length,
    controls: all.size,
    labels,
    full: counts(full, all),
    fixed: counts(closed, all),
    conditions: tests.size,
    conflicts: conflict.length,
    digest: createHash("sha256").update(JSON.stringify(hist)).digest("hex"),
  };
}
export function coverage() {
  const files = [];
  for (const [path, data] of contents("packages/core/src")) {
    if (
      path.endsWith(".ts") &&
      !testFile.test(path) &&
      !data.toString().startsWith("// Generated from")
    ) {
      files.push([path, data.toString()]);
    }
  }
  const totals = inspect(files.sort(([a], [b]) => (a < b ? -1 : 1)));
  invariant.equal(totals.files, 172);
  invariant.equal(totals.controls, 13_481);
  invariant.equal(
    Object.values(totals.labels).reduce((a, b) => a + b),
    totals.full.outer
  );
  return totals;
}
if (import.meta.main) {
  console.log(JSON.stringify(coverage()));
}
