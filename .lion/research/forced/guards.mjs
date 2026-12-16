import invariant from "node:assert/strict";
import ts from "typescript";
import { inspect } from "../drain/census.mjs";

const comparison = new Set([
  "===",
  "!==",
  ">",
  "<",
  ">=",
  "<=",
  "in",
  "instanceof",
  "&&",
  "||",
  "??",
]);
const ask = (n) =>
  ts.isCallExpression(n) &&
  ts.isIdentifier(n.expression) &&
  n.expression.text.startsWith("$ask");
const target = (raw) => {
  let n = raw;
  while (ts.isParenthesizedExpression(n)) {
    n = n.expression;
  }
  if (ask(n)) {
    return "use";
  }
  if (ts.isBinaryExpression(n)) {
    const op = n.operatorToken.getText();
    if (comparison.has(op)) {
      return op;
    }
  }
  if (
    ts.isPrefixUnaryExpression(n) &&
    n.operator === ts.SyntaxKind.ExclamationToken
  ) {
    return "!";
  }
};
const normalize = (source) =>
  source
    .replace(/\$handler\((\d)\)/g, "$handler$1,")
    .replace(/\| \$role\((\w+)\)/g, "| $role$1");
const parse = (file, text) => {
  const x = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  invariant.deepEqual(x.parseDiagnostics, []);
  return x;
};
// Each eligible slot is tied to an already charged node. Selection and
// classification have different costs. Do not count a second ternary as
// a predicate, nor a library's internal tests as additional local sites.
export function slots(root) {
  const out = [];
  function visit(n) {
    if (ts.isIfStatement(n) || ts.isConditionalExpression(n)) {
      const isIf = ts.isIfStatement(n);
      const test = isIf ? n.expression : n.condition;
      const op = target(test);
      if (op) {
        out.push({
          kind: isIf ? "statement" : "expression",
          at: test.getStart(),
          op,
        });
      }
    } else if (n.kind === ts.SyntaxKind.QuestionDotToken) {
      const kind = ts.isPropertyAccessExpression(n.parent)
        ? "member"
        : ts.isElementAccessExpression(n.parent)
          ? "element"
          : "call";
      invariant.ok(kind !== "call" || ts.isCallExpression(n.parent));
      out.push({ kind, at: n.getStart(), op: "QuestionDotToken" });
    }
    ts.forEachChild(n, visit);
  }
  visit(root);
  return out;
}
// Recover source positions independently of the earlier migration. Each
// residual argument was a distinct occurrence. Reject reordering/repetition.
export function mapping(root, library) {
  const source = root.text;
  const position = new Map();
  let at = 0,
    out = "";
  function copy(a, b) {
    for (let i = a; i < b; i++) {
      position.set(i, out.length + i - a);
    }
    out += source.slice(a, b);
  }
  function visit(n) {
    if (!ask(n)) {
      ts.forEachChild(n, visit);
      return;
    }
    const body = library[n.expression.text];
    invariant.equal(typeof body, "string");
    copy(at, n.getStart());
    const from = out.length;
    let i = 0,
      j = 0;
    for (const [m, k] of body.matchAll(/\$(\d+)/g)) {
      const p = body.indexOf(m, i);
      invariant.equal(Number(k), j);
      const arg = n.arguments[j++];
      out += body.slice(i, p);
      copy(arg.getStart(), arg.end);
      i = p + m.length;
    }
    invariant.equal(j, n.arguments.length);
    out += body.slice(i);
    position.set(n.getStart(), from);
    at = n.end;
  }
  visit(root);
  copy(at, source.length);
  return { position, out };
}

export function subjects(files, library, original) {
  const normalized = {},
    rows = [],
    byOperator = {};
  const opaque = [];
  for (const file of Object.keys(files).sort()) {
    const text = files[file];
    const input = normalize(text);
    normalized[file] = input;
    const root = parse(file, input);
    const partial = /\$(?:role|directions|handler|probe|binds)\(/.test(text);
    if (partial) {
      opaque.push(file);
    }
    const map = partial ? null : mapping(root, library);
    if (map) {
      invariant.ok(map.out === original[file], file);
    }
    for (const slot of slots(root)) {
      const { at, kind, op } = slot;
      const offset = map?.position.get(at);
      invariant.ok(!map || Number.isInteger(offset), file);
      rows.push({ file, kind, op, at, offset: offset ?? null });
      byOperator[op] = (byOperator[op] ?? 0) + 1;
    }
  }
  const ledger = inspect(normalized, library);
  for (const [op, n] of Object.entries(byOperator)) {
    invariant.ok(n <= ledger.all[op]);
  }
  invariant.equal(
    ledger.all.QuestionDotToken ?? 0,
    byOperator.QuestionDotToken ?? 0
  );
  return { rows, ledger, byOperator, opaque };
}
