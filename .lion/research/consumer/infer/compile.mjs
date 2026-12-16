// Source program = ordinary typed modules without optional tokens, plus
// the finite exception set for this one rule. No recovery hints for hits.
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
    function visit(n) {
      if (
        ts.isPropertyAccessExpression(n) ||
        ts.isElementAccessExpression(n) ||
        ts.isCallExpression(n)
      ) {
        if (n.questionDotToken) {
          throw new Error("Unresolved source");
        }
        const type = checker.getTypeAtLocation(n.expression);
        const absent =
          type.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined) ||
          (type.isUnion() &&
            type.types.some(
              (t) => t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)
            ));
        const member = ts.isPropertyAccessExpression(n);
        const pos = member
          ? n
              .getChildren(tree)
              .find((t) => t.kind === ts.SyntaxKind.DotToken)
              .getStart()
          : n.expression.end;
        calls.push({ pos, op: member ? "?" : "?.", absent: !!absent });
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
export function elaborate(sites, exceptions) {
  const out = {};
  for (const file of Object.keys(exceptions)) {
    if (!Object.hasOwn(sites, file)) {
      throw new Error("Unknown file");
    }
  }
  for (const [file, { text, calls }] of Object.entries(sites)) {
    const flips = new Set(exceptions[file]);
    if (flips.size !== (exceptions[file]?.length ?? 0)) {
      throw new Error("Duplicate correction");
    }
    let result = "",
      from = 0;
    for (const [i, { pos, op, absent }] of calls.entries()) {
      if (absent !== flips.delete(i)) {
        result += text.slice(from, pos) + op;
        from = pos;
      }
    }
    if (flips.size) {
      throw new Error("Unknown receiver");
    }
    out[file] = result + text.slice(from);
  }
  return out;
}
