import { join, relative } from "node:path";
import ts from "typescript";

export function readTypes(root) {
  const file = join(root, "tsconfig.json");
  const { config } = ts.readConfigFile(file, ts.sys.readFile);
  const { fileNames, options } = ts.parseJsonConfigFileContent(
    config,
    ts.sys,
    root,
    {},
    file
  );
  const roots = fileNames.filter(
    (f) =>
      f.startsWith(`${join(root, "src")}/`) &&
      f.endsWith(".ts") &&
      !f.includes("/tests/") &&
      !f.endsWith(".test.ts")
  );
  const program = ts.createProgram(roots, { ...options, types: ["node"] });
  const issues = [
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getSyntacticDiagnostics(),
  ];
  if (issues.length) {
    throw new Error(`Incomplete type basis: ${issues[0].code}`);
  }
  for (const issue of program.getSemanticDiagnostics()) {
    if ([2304, 2307, 2688, 7016].includes(issue.code)) {
      throw new Error(`Missing declaration: ${issue.code}`);
    }
  }
  const checker = program.getTypeChecker();
  const sites = {};
  for (const name of roots.sort()) {
    const tree = program.getSourceFile(name);
    if (tree.text.startsWith("// Generated from")) {
      continue;
    }
    const calls = [];
    // The same missing alternative can skip a read or select a handler.
    function absent(value) {
      const t = checker.getTypeAtLocation(value);
      const possible = t.isUnion() ? t.types : [t];
      if (possible.some((a) => a.flags & ts.TypeFlags.Undefined)) {
        return "undefined";
      }
      if (possible.some((a) => a.flags & ts.TypeFlags.Null)) {
        return "null";
      }
    }
    function visit(n) {
      if (
        ts.isPropertyAccessExpression(n) ||
        ts.isElementAccessExpression(n) ||
        ts.isCallExpression(n)
      ) {
        if (n.questionDotToken) {
          throw new Error("Unexpected operation");
        }
        const property = ts.isPropertyAccessExpression(n);
        const pos = property
          ? n
              .getChildren(tree)
              .find((t) => t.kind === ts.SyntaxKind.DotToken)
              .getStart()
          : n.expression.end;
        const op = property ? "?" : "?.";
        calls.push({ pos, op, proposed: absent(n.expression) ? op : "" });
      }
      const use = consumer(n);
      if (use && ts.isLeftHandSideExpression(n)) {
        const by = absent(n);
        const proposed = by ? ` ${accept(n, use) ? "!==" : "==="} ${by}` : "";
        calls.push({ pos: n.end, op: "test", proposed });
      }
      ts.forEachChild(n, visit);
    }
    visit(tree);
    sites[relative(root, name)] = {
      text: tree.text,
      calls: calls.sort((a, b) => a.pos - b.pos),
    };
  }
  return sites;
}
export function consumer(n) {
  const p = n.parent;
  if (!p) {
    return;
  }
  if (ts.isIfStatement(p) && p.expression === n) {
    return p.thenStatement;
  }
  if (ts.isConditionalExpression(p) && p.condition === n) {
    return p.whenTrue;
  }
  if (ts.isBinaryExpression(p)) {
    const token = p.operatorToken.kind;
    if (token === ts.SyntaxKind.AmpersandAmpersandToken) {
      return "all";
    }
    if (token === ts.SyntaxKind.BarBarToken) {
      return "any";
    }
  }
}
function accept(n, use) {
  if (typeof use === "string") {
    return use === "all";
  }
  const key = n.getText();
  if (use.getText().includes(key)) {
    return true;
  }
  const first = ts.isBlock(use) ? use.statements[0] : use;
  if (!first) {
    return false;
  }
  if (ts.isStatement(first)) {
    return !(
      ts.isReturnStatement(first) ||
      ts.isThrowStatement(first) ||
      ts.isContinueStatement(first) ||
      ts.isBreakStatement(first)
    );
  }
  return false;
}
const tests = new Set([
  "",
  " === undefined",
  " !== undefined",
  " === null",
  " !== null",
]);
export function elaborate(sites, exceptions) {
  const out = {};
  for (const file of Object.keys(exceptions)) {
    if (!Object.hasOwn(sites, file)) {
      throw new Error("Unknown file");
    }
  }
  for (const [file, { text, calls }] of Object.entries(sites)) {
    const given = exceptions[file] ?? [];
    const fixes = new Map(given);
    if (fixes.size !== given.length) {
      throw new Error("Duplicate choice");
    }
    let result = "",
      from = 0;
    for (const [i, { pos, op, proposed }] of calls.entries()) {
      let word = proposed;
      if (fixes.has(i)) {
        word = fixes.get(i);
        if (
          word === proposed ||
          !(op === "test" ? tests.has(word) : word === op || word === "")
        ) {
          throw new Error("Invalid correction");
        }
        fixes.delete(i);
      }
      if (word) {
        result += text.slice(from, pos) + word;
        from = pos;
      }
    }
    if (fixes.size) {
      throw new Error("Unknown site");
    }
    out[file] = result + text.slice(from);
  }
  return out;
}
