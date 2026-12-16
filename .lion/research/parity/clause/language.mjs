// Source language: the expression $ask(policy, a, b, ..., z) requests in
// order. Return the first reply satisfying the question, otherwise z itself.
// Preserve the dialect's grouping by accepting only canonical round trips.
import invariant from "node:assert/strict";
import ts from "typescript";

export const policy = { falsy: "&&", truthy: "||", present: "??" };
const choice = Object.fromEntries(
  Object.entries(policy).map(([key, op]) => [op, key])
);

function rewrite(code, change) {
  const root = ts.createSourceFile(
    "program.ts",
    code,
    ts.ScriptTarget.Latest,
    true
  );
  invariant.equal(root.parseDiagnostics.length, 0, "unreadable program");
  let at = 0,
    text = "";
  function write(left, right, replacement) {
    invariant.ok(at <= left && left <= right);
    text += code.slice(at, left) + replacement;
    at = right;
  }
  function visit(node) {
    if (!change(node, write, visit)) {
      ts.forEachChild(node, visit);
    }
  }
  visit(root);
  return text + code.slice(at);
}

export function read(code) {
  return rewrite(code, (node, write, visit) => {
    if (!ts.isBinaryExpression(node)) {
      return false;
    }
    const op = node.operatorToken.getText();
    if (!Object.hasOwn(choice, op)) {
      return false;
    }
    // TS parses a mixture of ?? and the Boolean operators and rejects it
    // later. Require an explicit parenthesis between the two families.
    if (ts.isBinaryExpression(node.parent)) {
      const outer = node.parent.operatorToken.getText();
      if (Object.hasOwn(choice, outer)) {
        invariant.equal(
          op === "??",
          outer === "??",
          "mixed operators need parentheses"
        );
      }
    }
    const later = [];
    let first = node;
    while (
      ts.isBinaryExpression(first) &&
      first.operatorToken.getText() === op
    ) {
      later.push(first);
      first = first.left;
    }
    write(node.getStart(), node.getStart(), `$ask(${choice[op]},`);
    visit(first);
    for (const part of later.reverse()) {
      const token = part.operatorToken;
      const start = token.getStart() - 1;
      invariant.equal(code[start], " ", "missing separator");
      write(start, token.end, ",");
      visit(part.right);
    }
    write(node.end, node.end, ")");
    return true;
  });
}

export function compile(source, record = () => {}) {
  const out = rewrite(source, (node, write, visit) => {
    if (!ts.isCallExpression(node) || node.expression.getText() !== "$ask") {
      return false;
    }
    const [test, head, ...tail] = node.arguments;
    invariant.ok(test && head && tail.length > 0, "empty question");
    const name = test.getText();
    invariant.ok(Object.hasOwn(policy, name), "unknown question");
    record(name, 1 + tail.length);
    write(node.getStart(), head.getStart(), "");
    visit(head);
    for (const term of tail) {
      write(term.pos - 1, term.pos, ` ${policy[name]}`);
      visit(term);
    }
    write(node.end - 1, node.end, "");
    return true;
  });
  invariant.equal(read(out), source, "noncanonical grouping, add parentheses");
  return out;
}
