// Ordered reply groups. Inference sees only operands and consumer context,
// with every policy name erased, including explicit overrides on nested groups.
import ts from "typescript";

const choices = { $q: "", $all: "&&", $any: "||", $present: "??" };
const ask = (node) =>
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  Object.hasOwn(choices, node.expression.text);
const unwrap = (node) =>
  ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;
function test(expr) {
  const x = unwrap(expr);
  if (
    ts.isBinaryExpression(x) &&
    /^(?:[<>]=?|===?|!==?|in|instanceof)$/.test(x.operatorToken.getText())
  ) {
    const op = x.operatorToken.getText();
    const nil = /^(undefined|null|false)$/.test(x.right.getText());
    if (op.startsWith("!") || op.startsWith("=")) {
      return {
        negative: op.startsWith("!") !== nil,
        subject: x.left.getText(),
        equal: op.startsWith("="),
      };
    }
    return { negative: op.startsWith("<") };
  }
  if (
    ts.isPrefixUnaryExpression(x) &&
    x.operator === ts.SyntaxKind.ExclamationToken
  ) {
    return { negative: true };
  }
  if (ask(x)) {
    return { negative: false };
  }
  if (
    ts.isCallExpression(x) &&
    /(?:^|\.)(?:is|has|can|should|must|includes|every|some|startsWith|endsWith|test|match)(?:[A-Z]|$)/.test(
      x.expression.getText()
    )
  ) {
    return { negative: false };
  }
}
function propose(node) {
  const terms = Array.from(node.arguments);
  // A direct mixed group requires the tighter binding inside the looser one.
  if (ask(node.parent)) {
    return "$all";
  }
  if (terms.some(ask)) {
    return "$any";
  }
  const [left, right] = terms;
  const a = test(left),
    b = test(right);
  if (
    a?.subject !== undefined &&
    a.subject === b?.subject &&
    a.equal === b.equal
  ) {
    return a.equal ? "$any" : "$all";
  }
  if (a) {
    return a.negative ? "$any" : "$all";
  }
  let inner = node;
  while (ts.isParenthesizedExpression(inner.parent)) {
    inner = inner.parent;
  }
  const p = inner.parent;
  if (
    ts.isIfStatement(p) ||
    ts.isWhileStatement(p) ||
    ts.isPrefixUnaryExpression(p) ||
    (ts.isConditionalExpression(p) && p.condition === inner) ||
    b
  ) {
    return "$all";
  }
  return "$present";
}
function parse(code) {
  const file = ts.createSourceFile(
    "input.ts",
    code,
    ts.ScriptTarget.Latest,
    true
  );
  if (file.parseDiagnostics.length) {
    throw new Error("Invalid program");
  }
  return file;
}
function rewrite(code, run) {
  const file = parse(code);
  let from = 0,
    out = "";
  function put(left, right, value) {
    if (from > left || right < left) {
      throw new Error("Overlapping edits");
    }
    out += code.slice(from, left) + value;
    from = right;
  }
  function walk(n) {
    if (!run(n, put, walk)) {
      ts.forEachChild(n, walk);
    }
  }
  walk(file);
  return out + code.slice(from);
}
function erase(program) {
  const policies = [];
  const plain = rewrite(program, (n, put) => {
    if (ask(n)) {
      policies.push(n.expression.text);
      put(n.expression.getStart(), n.expression.end, "$q");
    }
  });
  return { plain, policies };
}
function emit(plain, policies, check) {
  let i = 0;
  const out = rewrite(plain, (n, put, walk) => {
    if (!ask(n)) {
      return false;
    }
    const [first, ...tail] = n.arguments;
    if (
      !(first && tail.length) ||
      n.arguments.hasTrailingComma ||
      n.typeArguments ||
      n.questionDotToken ||
      n.arguments.some(ts.isSpreadElement)
    ) {
      throw new Error("Invalid question");
    }
    const guess = propose(n);
    const policy = policies[i++];
    const name = policy === "$q" ? guess : policy;
    const op = choices[name];
    check({ policy, guess, name, arity: n.arguments.length });
    put(n.getStart(), first.getStart(), "");
    walk(first);
    for (const arg of tail) {
      if (plain[arg.pos - 1] !== ",") {
        throw new Error("Invalid separator");
      }
      put(arg.pos - 1, arg.pos, ` ${op}`);
      walk(arg);
    }
    put(n.end - 1, n.end, "");
    return true;
  });
  if (i !== policies.length) {
    throw new Error("Incomplete replay");
  }
  return out;
}
const byOp = Object.fromEntries(
  Object.entries(choices)
    .filter(([, op]) => op)
    .map(([n, op]) => [op, n])
);
function migrate(raw, record) {
  const labels = [];
  const plain = rewrite(raw, (n, put, walk) => {
    if (ts.isIdentifier(n) && Object.hasOwn(choices, n.text)) {
      throw new Error("Reserved question name");
    }
    if (!ts.isBinaryExpression(n)) {
      return false;
    }
    const op = n.operatorToken.getText();
    if (!Object.hasOwn(byOp, op)) {
      return false;
    }
    if (ts.isBinaryExpression(n.parent)) {
      const outer = n.parent.operatorToken.getText();
      if (Object.hasOwn(byOp, outer) && (outer === "??") !== (op === "??")) {
        throw new Error("Mixed questions");
      }
    }
    const later = [];
    let a = n;
    while (ts.isBinaryExpression(a) && a.operatorToken.getText() === op) {
      later.push(a);
      a = a.left;
    }
    labels.push(byOp[op]);
    put(n.getStart(), n.getStart(), "$q(");
    walk(a);
    for (const next of later.reverse()) {
      const token = next.operatorToken;
      const start = token.getStart() - 1;
      if (raw[start] !== " ") {
        throw new Error("Noncanonical separator");
      }
      put(start, token.end, ",");
      walk(next.right);
    }
    put(n.end, n.end, ")");
    return true;
  });
  const expected = [];
  const back = emit(plain, labels, (row) => {
    expected.push(row.guess);
    record(row);
  });
  if (back !== raw) {
    throw new Error("Source did not round trip");
  }
  let i = 0;
  return rewrite(plain, (n, put) => {
    if (ask(n)) {
      const label = labels[i];
      if (label !== expected[i++]) {
        put(n.expression.getStart(), n.expression.end, label);
      }
    }
  });
}
export function read(raw, record = () => {}) {
  return migrate(raw, record);
}
export function compile(program, record = () => {}) {
  const { plain, policies } = erase(program);
  const code = emit(plain, policies, record);
  const labels = [];
  const check = migrate(code, (row) => labels.push(row.name));
  const again = erase(check);
  if (
    again.plain !== plain ||
    labels.some((l, i) => policies[i] !== "$q" && policies[i] !== l)
  ) {
    throw new Error("Ambiguous grouping");
  }
  return code;
}
