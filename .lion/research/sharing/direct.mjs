import ts from "typescript";

// Only the right operand is pending. Re-enter its computation on every use.
const binary = {
  __proto__: null,
  "&&": (x, y, read) => x && y(read),
  "||": (x, y, read) => x || y(read),
  "??": (x, y, read) => x ?? y(read),
  "===": (x, y, read) => x === y(read),
  "!==": (x, y, read) => x !== y(read),
  "<": (x, y, read) => x < y(read),
  ">": (x, y, read) => x > y(read),
  "<=": (x, y, read) => x <= y(read),
  ">=": (x, y, read) => x >= y(read),
  in: (x, y, read) => x in y(read),
  instanceof: (x, y, read) => x instanceof y(read),
};

const hole = /^\$(0|[1-9]\d*)$/;
const forbidden = /[^\s$0-9a-z!=<>?&|:()]/;
export const mixed = (a, b) => a === "??" && (b === "||" || b === "&&");
export function direct(source) {
  if (typeof source !== "string" || forbidden.test(source)) {
    throw new SyntaxError("Invalid characters");
  }
  const file = ts.createSourceFile("q.ts", source, ts.ScriptTarget.Latest);
  const [statement] = file.statements;
  if (
    file.parseDiagnostics.length ||
    file.statements.length !== 1 ||
    !ts.isExpressionStatement(statement)
  ) {
    throw new SyntaxError("Expected one expression");
  }
  const holes = new Set();
  function lower(n, outer) {
    if (ts.isIdentifier(n) && hole.test(n.text)) {
      const i = Number(n.text.slice(1));
      holes.add(i);
      return (read) => read(i);
    }
    if (ts.isParenthesizedExpression(n)) {
      return lower(n.expression);
    }
    if (
      ts.isPrefixUnaryExpression(n) &&
      n.operator === ts.SyntaxKind.ExclamationToken
    ) {
      const arg = lower(n.operand);
      return (read) => !arg(read);
    }
    if (ts.isConditionalExpression(n)) {
      const test = lower(n.condition);
      const yes = lower(n.whenTrue);
      const no = lower(n.whenFalse);
      return (read) => (test(read) ? yes(read) : no(read));
    }
    if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.getText(file);
      const apply = binary[op];
      // TypeScript parses unparenthesized ?? with && or || without a diagnostic.
      if (apply && !mixed(op, outer) && !mixed(outer, op)) {
        const left = lower(n.left, op);
        const right = lower(n.right, op);
        return (read) => apply(left(read), right, read);
      }
    }
    throw new SyntaxError("Expected a binder-free decision");
  }
  const run = lower(statement.expression);
  for (const i of holes) {
    if (i >= holes.size) {
      throw new SyntaxError("Expected consecutive holes from $0");
    }
  }
  return run;
}
