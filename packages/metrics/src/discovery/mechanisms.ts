import ts from "typescript";

type Report = (kind: string, node: ts.Node) => void;

const field = (node: ts.ObjectLiteralExpression, key: string) =>
  node.properties.find(
    (p): p is ts.PropertyAssignment =>
      ts.isPropertyAssignment(p) &&
      (ts.isStringLiteral(p.name) || ts.isIdentifier(p.name)) &&
      p.name.text === key
  );

const headed = (node: ts.Node | undefined, name: string): boolean => {
  if (!(node && ts.isArrayLiteralExpression(node))) {
    return false;
  }
  const head = node.elements[0];
  return !!head && ts.isStringLiteral(head) && head.text === name;
};

const containsForm = (node: ts.Node, name: string): boolean => {
  if (!ts.isArrayLiteralExpression(node) || headed(node, "quote")) {
    return false;
  }
  return (
    headed(node, name) || node.elements.some((item) => containsForm(item, name))
  );
};

export const lionMechanisms = (node: ts.Node, report: Report) => {
  if (ts.isObjectLiteralExpression(node)) {
    const body = field(node, "body")?.initializer;
    if (
      body &&
      field(node, "export")?.initializer.kind === ts.SyntaxKind.TrueKeyword &&
      field(node, "name") &&
      field(node, "params") &&
      containsForm(body, "cond")
    ) {
      report("conditional_export", node);
    }
  }
  if (!ts.isArrayLiteralExpression(node)) {
    return;
  }
  const [, arg, prefix] = node.elements;
  if (headed(node, "cond")) {
    const labels = node.elements
      .slice(1)
      .map((branch) =>
        ts.isArrayLiteralExpression(branch) ? branch.elements[1] : undefined
      );
    if (
      labels.every((x) => x && ts.isStringLiteral(x)) &&
      new Set(labels.map((x) => x?.getText())).size > 1 &&
      headed(node.elements.at(-1), "else")
    ) {
      report("outcome_ladder", node);
    }
  }
  if (
    headed(node, "string/startsWith") &&
    prefix &&
    ts.isArrayLiteralExpression(prefix) &&
    headed(prefix, "quote")
  ) {
    const path = prefix.elements[1];
    if (path && ts.isStringLiteral(path) && path.text.endsWith("/")) {
      report("path_prefix", node);
    }
  }
  if (headed(node, "proof/prove") && arg && ts.isObjectLiteralExpression(arg)) {
    const map = field(arg, "map");
    if (map && field(arg, "concrete") && field(arg, "abstract")) {
      report("refinement_projection", map);
    }
  }
  if (headed(node, "rule")) {
    const headExpr =
      arg && ts.isArrayLiteralExpression(arg)
        ? arg
        : arg &&
            ts.isStringLiteral(arg) &&
            prefix &&
            ts.isArrayLiteralExpression(prefix)
          ? prefix
          : undefined;
    if (
      headExpr &&
      (containsForm(node, "not") || containsForm(headExpr, "cond"))
    ) {
      report("rule_filter", node);
    }
  }
};

const adjacent = (node: ts.Statement, offset: number) => {
  const parent = node.parent;
  if (!(ts.isBlock(parent) || ts.isSourceFile(parent))) {
    return;
  }
  return parent.statements[parent.statements.indexOf(node) + offset];
};
const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isAsExpression(node) || ts.isParenthesizedExpression(node)
    ? unwrap(node.expression)
    : node;
const forwards = (branch: ts.Expression, name: string) =>
  ts.isArrowFunction(branch) &&
  ts.isCallExpression(branch.body) &&
  branch.body.expression.getText() === name;
const fetchReceiver = (node: ts.VariableStatement) => {
  const [decl] = node.declarationList.declarations;
  if (
    !(
      decl &&
      ts.isIdentifier(decl.name) &&
      decl.initializer &&
      ts.isPropertyAccessExpression(decl.initializer)
    ) ||
    decl.initializer.name.text !== "fetch"
  ) {
    return false;
  }
  const next = adjacent(node, 1);
  if (
    !(
      next &&
      ts.isExpressionStatement(next) &&
      ts.isBinaryExpression(next.expression)
    ) ||
    next.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken
  ) {
    return false;
  }
  const choice = unwrap(next.expression.right);
  if (!ts.isConditionalExpression(choice)) {
    return false;
  }
  const condition = choice.condition;
  const comparison =
    ts.isBinaryExpression(condition) &&
    condition.operatorToken.kind === ts.SyntaxKind.BarBarToken
      ? condition.right
      : condition;
  return (
    ts.isBinaryExpression(comparison) &&
    comparison.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    comparison.left.getText() === decl.name.text &&
    comparison.right.getText() === "globalThis.fetch" &&
    forwards(choice.whenTrue, "globalThis.fetch") &&
    forwards(choice.whenFalse, decl.name.text)
  );
};

const binaryMechanisms = (n: ts.BinaryExpression, report: Report) => {
  const { left, right, operatorToken } = n;
  const op = operatorToken.kind;
  if (
    op === ts.SyntaxKind.EqualsToken &&
    ts.isIdentifier(left) &&
    ts.isPropertyAccessExpression(right) &&
    right.name.text ===
      `previous${left.text.charAt(0).toUpperCase()}${left.text.slice(1)}`
  ) {
    const loop = ts.findAncestor(
      n,
      (node) => ts.isWhileStatement(node) || ts.isFunctionLike(node)
    );
    if (loop && ts.isWhileStatement(loop)) {
      report("chain_step", n);
    }
  }
  if (
    op === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    ts.isPropertyAccessExpression(left) &&
    ts.isNumericLiteral(right) &&
    right.text === "0"
  ) {
    let root: ts.Node = n;
    while (
      ts.isBinaryExpression(root.parent) &&
      root.parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      root = root.parent;
    }
    if (
      root !== n &&
      ts.isPropertyAssignment(root.parent) &&
      root.parent.name.getText() === "ok"
    ) {
      report("zero_required", n);
    }
  }
  if (
    op === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    ts.isElementAccessExpression(left) &&
    left.argumentExpression.getText() === "0" &&
    ts.isStringLiteral(right)
  ) {
    report("form_dispatch", n);
  }
  if (
    op !== ts.SyntaxKind.GreaterThanToken &&
    op !== ts.SyntaxKind.LessThanToken
  ) {
    return;
  }
  if (
    ts.isPropertyAccessExpression(left) &&
    left.name.text === "length" &&
    ts.isNumericLiteral(right) &&
    right.text !== "0"
  ) {
    report("size_threshold", n);
  }
  if (
    ts.isCallExpression(left) &&
    left.expression.getText() === "Buffer.byteLength"
  ) {
    report("byte_bound", n);
  }
  if (
    ts.isPropertyAccessExpression(left) &&
    ts.isPropertyAccessExpression(right) &&
    left.name.text === right.name.text &&
    ["left", "top", "bottom", "right"].includes(left.name.text) &&
    ts.isBinaryExpression(n.parent) &&
    n.parent.operatorToken.kind === ts.SyntaxKind.BarBarToken &&
    n.parent.left === n
  ) {
    report("view_boundary", n);
  }
};

const batchPartition = (
  call: ts.CallExpression,
  start: ts.Expression,
  end: ts.Expression
) => {
  if (
    !(
      ts.isIdentifier(start) &&
      ts.isBinaryExpression(end) &&
      end.operatorToken.kind === ts.SyntaxKind.PlusToken &&
      ts.isNumericLiteral(end.right) &&
      Number(end.right.text) > 0 &&
      end.left.getText() === start.text
    )
  ) {
    return false;
  }
  const loop = ts.findAncestor(
    call,
    (node) => ts.isForStatement(node) || ts.isFunctionLike(node)
  );
  if (!(loop && ts.isForStatement(loop))) {
    return false;
  }
  const step = loop.incrementor;
  return (
    step &&
    ts.isBinaryExpression(step) &&
    step.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken &&
    step.left.getText() === start.text &&
    step.right.getText() === end.right.getText()
  );
};

export const sourceMechanisms = (n: ts.Node, report: Report) => {
  if (ts.isArrayLiteralExpression(n) && headed(n, "run")) {
    const [, cwd, workspace, script] = n.elements;
    if (
      cwd &&
      ts.isStringLiteral(cwd) &&
      cwd.text === "--cwd" &&
      workspace &&
      ts.isStringLiteral(workspace) &&
      script &&
      ts.isStringLiteral(script) &&
      ["test", "test:e2e", "check", "verify"].includes(script.text)
    ) {
      report("workspace_check", n);
    }
  }
  if (
    ts.isObjectBindingPattern(n) &&
    n.elements.some((e) => e.dotDotDotToken) &&
    n.elements.some(
      (e) => e.propertyName && ts.isIdentifier(e.name) && e.name.text === "_"
    )
  ) {
    report("field_omission", n);
  }
  if (ts.isBinaryExpression(n)) {
    binaryMechanisms(n, report);
  }
  if (ts.isVariableStatement(n) && fetchReceiver(n)) {
    report("fetch_receiver", n);
  }
  if (
    ts.isYieldExpression(n) &&
    n.asteriskToken &&
    n.expression?.getText() === "LionDatabaseService"
  ) {
    report("live_database", n);
  }
  if (ts.isPropertyAssignment(n)) {
    const key = n.name.getText();
    const value = n.initializer;
    if (
      key === "preserveHistory" &&
      (value.kind === ts.SyntaxKind.TrueKeyword ||
        value.kind === ts.SyntaxKind.FalseKeyword)
    ) {
      report("history_retention", n);
    }
    if (ts.isArrayLiteralExpression(value) && value.elements.length === 1) {
      const first = value.elements[0];
      if (
        first &&
        ts.isSpreadElement(first) &&
        first.expression.getText() === key
      ) {
        report("collection_copy", n);
      }
    }
  }
  if (
    ts.isConditionalExpression(n) &&
    ts.isBinaryExpression(n.condition) &&
    n.condition.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    ts.isStringLiteral(n.condition.right) &&
    n.condition.right.text === "" &&
    n.whenTrue.getText() === "undefined" &&
    ts.isCallExpression(n.whenFalse)
  ) {
    report("missing_input", n);
  }
  if (!ts.isCallExpression(n)) {
    return;
  }
  const [first, second] = n.arguments;
  if (
    ts.isIdentifier(n.expression) &&
    n.expression.text === "requireCondition" &&
    first &&
    second &&
    ts.isBinaryExpression(first)
  ) {
    report("precondition", n);
  }
  if (
    ts.isIdentifier(n.expression) &&
    n.expression.text === "publish" &&
    ts.isExpressionStatement(n.parent)
  ) {
    const prev = adjacent(n.parent, -1);
    if (
      prev &&
      ts.isExpressionStatement(prev) &&
      ts.isYieldExpression(prev.expression) &&
      prev.expression.asteriskToken &&
      prev.expression.expression?.getText() === "write"
    ) {
      report("write_before_publish", n);
    }
  }
  if (!ts.isPropertyAccessExpression(n.expression)) {
    return;
  }
  const method = n.expression.name.text;
  if (
    method === "filter" &&
    first &&
    ts.isArrowFunction(first) &&
    ts.isBinaryExpression(first.body) &&
    first.body.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    ts.isPropertyAccessExpression(first.body.left) &&
    ts.isPropertyAccessExpression(first.body.right) &&
    first.parameters[0]?.name.getText() ===
      first.body.left.expression.getText() &&
    first.body.right.expression.getText() !==
      first.body.left.expression.getText()
  ) {
    report("key_filter", n);
  }
  if (
    method === "slice" &&
    first &&
    second &&
    batchPartition(n, first, second)
  ) {
    report("batch_partition", n);
  }
  if (
    method === "commit" &&
    second &&
    ts.isObjectLiteralExpression(second) &&
    field(second, "idempotencyKey")
  ) {
    report("keyed_commit", n);
  }
  if (
    method === "find" &&
    first &&
    ts.isArrowFunction(first) &&
    ts.isCallExpression(first.body) &&
    ts.isPropertyAccessExpression(first.body.expression) &&
    first.body.expression.name.text === "every" &&
    ts.isPropertyAccessExpression(first.body.expression.expression) &&
    first.body.expression.expression.name.text === "reads"
  ) {
    report("trace_reuse", n);
  }
  if (
    method === "has" &&
    ts.isPrefixUnaryExpression(n.parent) &&
    n.parent.operator === ts.SyntaxKind.ExclamationToken
  ) {
    const test = n.parent.parent;
    const guard =
      ts.isBinaryExpression(test) &&
      test.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
        ? test.parent
        : test;
    if (ts.isIfStatement(guard)) {
      const body = guard.thenStatement;
      const ret = ts.isBlock(body) ? body.statements[0] : body;
      if (
        ret &&
        ts.isReturnStatement(ret) &&
        ret.expression &&
        ts.isCallExpression(unwrap(ret.expression))
      ) {
        report("ownership_check", n.parent);
      }
    }
  }
};
