// GF.BIND counts syntax, including possible shadowing of undefined. A preceding
// initializer need not be pure, or even the last initializer in its statement.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import ts from "typescript";
import { inventory } from "../implicit/inventory.mjs";

const constants = new Set([
  "undefined",
  "null",
  "true",
  "false",
  "0",
  "1",
  "-1",
  '""',
  "''",
  "[]",
  "{}",
]);
function strip(expr) {
  let node = expr;
  while (ts.isParenthesizedExpression(node)) {
    node = node.expression;
  }
  return node;
}
function test(expr) {
  const node = strip(expr);
  if (
    !ts.isBinaryExpression(node) ||
    node.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken
  ) {
    return;
  }
  const left = strip(node.left);
  const right = strip(node.right);
  for (const [name, value] of [
    [left, right],
    [right, left],
  ]) {
    if (
      ts.isIdentifier(name) &&
      (value.kind === ts.SyntaxKind.NullKeyword ||
        (ts.isIdentifier(value) && value.text === "undefined"))
    ) {
      return [name.text, ts.isIdentifier(value) ? value.text : "null"];
    }
  }
}

function binds(pattern, name) {
  if (ts.isIdentifier(pattern)) {
    return pattern.text === name;
  }
  return pattern.elements.some(
    (element) => ts.isBindingElement(element) && binds(element.name, name)
  );
}
function loopBinder(loop, name) {
  if (
    !(
      ts.isForOfStatement(loop) ||
      ts.isForInStatement(loop) ||
      ts.isForStatement(loop)
    )
  ) {
    return false;
  }
  const init = loop.initializer;
  if (!init) {
    return false;
  }
  if (ts.isVariableDeclarationList(init)) {
    return init.declarations.some((d) => binds(d.name, name));
  }
  // Also include a direct assignment to an existing loop variable.
  const expr = strip(init);
  if (!ts.isForStatement(loop)) {
    return ts.isIdentifier(expr) && expr.text === name;
  }
  return (
    ts.isBinaryExpression(expr) &&
    expr.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isIdentifier(expr.left) &&
    expr.left.text === name
  );
}
function origin(node, name) {
  const block = node.parent;
  const index = block.statements?.indexOf(node);
  if (index > 0) {
    const prev = block.statements[index - 1];
    if (
      ts.isVariableStatement(prev) &&
      prev.declarationList.declarations.some(
        (d) => d.initializer && binds(d.name, name)
      )
    ) {
      return "bind";
    }
  }
  if (index !== 0 || !ts.isBlock(block)) {
    return;
  }
  const owner = block.parent;
  if (
    ts.isFunctionLike(owner) &&
    owner.parameters.some((p) => binds(p.name, name))
  ) {
    return "parameter";
  }
  if (loopBinder(owner, name)) {
    return "loop";
  }
}

// As in GF.EXIT, an empty return has its own label. Returning the missing
// literal is the sole propagation rule. Neither a throw nor an else qualifies.
function classify(node) {
  if (node.elseStatement) {
    return [false, "else"];
  }
  let body = node.thenStatement;
  if (ts.isBlock(body)) {
    if (body.statements.length !== 1) {
      return [false, "complex"];
    }
    body = body.statements[0];
  }
  if (ts.isReturnStatement(body)) {
    if (!body.expression) {
      return [true, "void"];
    }
    const value = strip(body.expression).getText();
    return constants.has(value) ? [true, value] : [false, "returnExpr"];
  }
  if (ts.isContinueStatement(body)) {
    return body.label ? [false, "namedContinue"] : [true, "continue"];
  }
  if (ts.isBreakStatement(body)) {
    return body.label ? [false, "namedBreak"] : [true, "break"];
  }
  return [false, ts.isThrowStatement(body) ? "throw" : "complex"];
}

const counts = () => ({ direct: 0, fixed: 0, propagated: 0 });
export function inspect(files) {
  const total = counts();
  const kind = { bind: counts(), parameter: counts(), loop: counts() };
  const absent = { null: counts(), undefined: counts() };
  const responses = { null: {}, undefined: {} };
  const outcomes = {};
  const other = {};
  const seen = new Map();
  const hash = createHash("sha256");
  function record(path, node) {
    const pair = test(node.expression);
    if (!pair) {
      return;
    }
    const [name, missing] = pair;
    const source = origin(node, name);
    if (!source) {
      return;
    }
    const [fixed, tag] = classify(node);
    for (const counter of [total, kind[source], absent[missing]]) {
      counter.direct++;
      counter.fixed += Number(fixed);
      counter.propagated += Number(fixed && tag === missing);
    }
    const bins = fixed ? outcomes : other;
    bins[tag] = (bins[tag] ?? 0) + 1;
    const row = responses[missing];
    row[tag] = (row[tag] ?? 0) + 1;
    if (fixed) {
      const guard = node.expression.getText();
      if (!seen.has(guard)) {
        seen.set(guard, new Map());
      }
      const replies = seen.get(guard);
      const answer = tag === "''" ? '""' : tag;
      if (!replies.has(answer)) {
        const { line } = node
          .getSourceFile()
          .getLineAndCharacterOfPosition(node.getStart());
        replies.set(answer, { path, line: line + 1, source, answer });
      }
    }
    hash.update(
      JSON.stringify([
        path,
        node.getStart(),
        source,
        missing,
        fixed,
        tag,
        node.getText(),
      ])
    );
  }
  const paths = Object.keys(files).sort();
  for (const path of paths) {
    const raw = files[path];
    const tree = ts.createSourceFile(path, raw, ts.ScriptTarget.Latest, true);
    invariant.equal(tree.parseDiagnostics.length, 0, path);
    hash.update(JSON.stringify([path, raw]));
    function visit(node) {
      if (ts.isIfStatement(node)) {
        record(path, node);
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  const disagreements = [...seen].filter(([, replies]) => replies.size > 1);
  const example = disagreements[0];
  return {
    files: paths.length,
    ...total,
    kind,
    absent,
    responses,
    outcomes,
    other,
    conditions: seen.size,
    conflicts: disagreements.length,
    example: example
      ? { guard: example[0], replies: [...example[1].values()] }
      : null,
    digest: hash.digest("hex"),
  };
}

export function census() {
  const inputs = inventory();
  const core = inspect(inputs.core);
  const tool = inspect(inputs.tool);
  const all = inspect({ ...inputs.core, ...inputs.tool });
  invariant.equal(all.files, 199);
  for (const key of Object.keys(counts())) {
    invariant.equal(all[key], core[key] + tool[key]);
  }
  invariant.ok(core.direct && tool.direct && all.fixed && all.propagated);
  return { core, tool, all };
}
if (import.meta.main) {
  console.log(JSON.stringify(census(), null, 2));
}
