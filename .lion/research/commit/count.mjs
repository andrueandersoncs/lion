// Independent audit of the two TypeScript projections. The $end prefix is
// reserved for whole statements. The spans outside these edits must match
// exactly, including comments and line breaks. No compiler tables are used.
import invariant from "node:assert/strict";
import ts from "typescript";

const binary = new Set(["===", "!==", "<", ">", "<=", ">="]);
const closed = new Set(["null", "undefined", "true", "false", "[]"]);
const record = (m) => (m instanceof Map ? Object.fromEntries(m) : m);

function scan(file, source) {
  const ast = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  invariant.equal(ast.parseDiagnostics.length, 0, file);
  const starts = new Map(),
    calls = [],
    residual = [];
  function visit(n) {
    if (ts.isIfStatement(n) && ts.isBlock(n.parent)) {
      starts.set(n.getStart(), n);
    }
    if (
      ts.isCallExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text.startsWith("$ask")
    ) {
      residual.push(n.expression.text);
    }
    if (ts.isIdentifier(n) && n.text.startsWith("$end")) {
      const call = n.parent,
        statement = call.parent;
      invariant.ok(ts.isCallExpression(call) && call.expression === n);
      invariant.ok(
        ts.isExpressionStatement(statement) && ts.isBlock(statement.parent)
      );
      invariant.ok(!(call.questionDotToken || call.typeArguments));
      invariant.ok(!call.arguments.some(ts.isSpreadElement));
      invariant.equal(
        source.slice(n.getStart(), call.arguments.pos),
        `${n.text}(`
      );
      invariant.equal(source.slice(call.end, statement.end), ";");
      calls.push({ name: n.text, statement, args: call.arguments });
    }
    ts.forEachChild(n, visit);
  }
  visit(ast);
  return { starts, calls, residual };
}

// Recover the exact ordered argument strings from one *original* if.
// Literal returns in the closed vocabulary must use their fixed rule.
// Labelled break and continue cannot be represented by these rules.
function operands(row, { test, exit }) {
  invariant.ok(ts.isIfStatement(row) && !row.elseStatement);
  const cond = row.expression,
    body = row.thenStatement;
  const args = [];
  if (test === "truth") {
    invariant.ok(
      !(
        ts.isPrefixUnaryExpression(cond) &&
        cond.operator === ts.SyntaxKind.ExclamationToken
      )
    );
    invariant.ok(
      !(ts.isBinaryExpression(cond) && binary.has(cond.operatorToken.getText()))
    );
    args.push(cond.getText());
  } else if (test === "!") {
    invariant.ok(
      ts.isPrefixUnaryExpression(cond) &&
        cond.operator === ts.SyntaxKind.ExclamationToken
    );
    args.push(cond.operand.getText());
  } else {
    invariant.ok(binary.has(test) && ts.isBinaryExpression(cond));
    invariant.equal(cond.operatorToken.getText(), test);
    args.push(cond.left.getText(), cond.right.getText());
  }
  invariant.ok(ts.isBlock(body) && body.statements.length === 1);
  const [step] = body.statements;
  if (exit === "break" || exit === "continue") {
    invariant.ok(
      exit === "break"
        ? ts.isBreakStatement(step)
        : ts.isContinueStatement(step)
    );
    invariant.ok(!step.label);
  } else {
    invariant.ok(
      exit === "throw" ? ts.isThrowStatement(step) : ts.isReturnStatement(step)
    );
    if (exit === "throw" || exit === "return") {
      invariant.ok(step.expression);
      invariant.ok(exit === "throw" || !closed.has(step.expression.getText()));
      args.push(step.expression.getText());
    } else if (exit === "void") {
      invariant.equal(step.expression, undefined);
    } else {
      invariant.ok(closed.has(exit));
      invariant.equal(step.expression?.getText(), exit);
    }
  }
  return args;
}

function compare(file, a, b, definitions, total) {
  const original = scan(file, a),
    changed = scan(file, b);
  invariant.equal(original.calls.length, 0, file);
  invariant.deepEqual(original.residual, changed.residual, file);
  let old = 0,
    next = 0;
  for (const { name, statement, args } of changed.calls) {
    const begin = statement.getStart();
    invariant.ok(begin >= next && args.length > 0);
    const offset = old + begin - next;
    invariant.equal(a.slice(old, offset), b.slice(next, begin), file);
    const first = original.starts.get(offset);
    invariant.ok(
      first && Object.hasOwn(definitions, name),
      `${file}:${offset} ${name}`
    );
    const rule = definitions[name];
    const list = first.parent.statements;
    const at = list.indexOf(first);
    let rows = 0,
      arg = 0;
    while (arg < args.length) {
      const row = list[at + rows];
      invariant.ok(row);
      if (rows > 0) {
        invariant.match(a.slice(old, row.getStart()), /^\s*$/);
      }
      for (const operand of operands(row, rule)) {
        invariant.equal(
          args[arg]?.getText(),
          operand,
          `${file}:${offset} operand ${arg}`
        );
        arg++;
      }
      old = row.end;
      rows++;
    }
    next = statement.end;
    total.sites += rows;
    total.uses++;
    total.args += arg;
    total.groups += Number(rows > 1);
    if (rule.exit === "return" || rule.exit === "throw") {
      total.open += rows;
    }
  }
  invariant.equal(a.slice(old), b.slice(next), file);
  if (changed.calls.length > 0) {
    total.modules.push(file);
  }
}

export function count(before, after, definitions) {
  const a = record(before),
    b = record(after);
  const files = Object.keys(a).sort();
  invariant.deepEqual(files, Object.keys(b).sort());
  const total = {
    sites: 0,
    uses: 0,
    open: 0,
    groups: 0,
    files: 0,
    args: 0,
    modules: [],
  };
  for (const file of files) {
    compare(file, a[file], b[file], definitions, total);
  }
  total.files = total.modules.length;
  return total;
}
