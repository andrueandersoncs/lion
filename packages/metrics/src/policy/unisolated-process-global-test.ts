/**
 * Modular AST-based policy extension banning unisolated process-global state
 * probes or mutations (`process.memoryUsage`, `process.chdir`, `process.exitCode`
 * writes, `process.env` writes/deletes, `vi.stubEnv`/`vi.stubGlobal`/`vi.useFakeTimers`/
 * `vi.spyOn(process, ...)`, and failpoint arming/clearing) inside active Vitest
 * concurrent scopes (`sequence: { concurrent: true }` or `describe.concurrent` /
 * `it.concurrent` / `{ concurrent: true }`) without `{ concurrent: false }`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import type {
  PolicyExtensionSpec,
  PolicyViolationHintInput,
  WorkspacePackageLike,
} from "./types.ts";

const TEST_FILE_RE = /\.test\.tsx?$/;

const VITEST_SUITE_OR_TEST_ROOTS = new Set(["describe", "it", "test"]);
const VITEST_HOOK_ROOTS = new Set([
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
]);
const PROCESS_GLOBAL_METHODS = new Set(["chdir", "memoryUsage"]);
const VI_GLOBAL_METHODS = new Set([
  "stubEnv",
  "stubGlobal",
  "unstubAllEnvs",
  "unstubAllGlobals",
  "useFakeTimers",
]);
const FAILPOINT_CALLS = new Set([
  "armFailpoint",
  "clearFailpoints",
  "resetFailpoints",
  "setFailpoint",
]);

export interface UnisolatedProcessGlobalFinding {
  readonly hazard: string;
  readonly line: number;
}

const lineNumberOf = (sf: ts.SourceFile, node: ts.Node): number =>
  sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

const unwrapExpr = (expr: ts.Expression): ts.Expression => {
  let cur = expr;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
};

const propNameText = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;

const booleanPropertyValue = (
  obj: ts.ObjectLiteralExpression,
  key: string
): boolean | undefined => {
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop) || propNameText(prop.name) !== key) {
      continue;
    }
    const init = unwrapExpr(prop.initializer);
    if (init.kind === ts.SyntaxKind.TrueKeyword) {
      return true;
    }
    if (init.kind === ts.SyntaxKind.FalseKeyword) {
      return false;
    }
  }
  return undefined;
};

/**
 * Returns `true` iff `vitestConfigSource` enables `sequence: { concurrent: true }`.
 */
export const vitestConfigEnablesConcurrency = (
  vitestConfigSource: string
): boolean => {
  const sf = ts.createSourceFile(
    "vitest.config.ts",
    vitestConfigSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  let enabled = false;
  const visit = (node: ts.Node) => {
    if (enabled) {
      return;
    }
    if (
      ts.isPropertyAssignment(node) &&
      propNameText(node.name) === "sequence"
    ) {
      const init = unwrapExpr(node.initializer);
      if (
        ts.isObjectLiteralExpression(init) &&
        booleanPropertyValue(init, "concurrent") === true
      ) {
        enabled = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return enabled;
};

interface CalleeChainInfo {
  readonly modifiers: readonly string[];
  readonly root: string | undefined;
}

const analyzeCalleeChain = (rawExpr: ts.Expression): CalleeChainInfo => {
  const modifiers: string[] = [];
  let cur = unwrapExpr(rawExpr);
  while (true) {
    if (ts.isIdentifier(cur)) {
      return { modifiers, root: cur.text };
    }
    if (ts.isPropertyAccessExpression(cur)) {
      modifiers.push(cur.name.text);
      cur = unwrapExpr(cur.expression);
      continue;
    }
    if (ts.isCallExpression(cur)) {
      cur = unwrapExpr(cur.expression);
      continue;
    }
    return { modifiers, root: undefined };
  }
};

const isProcessMember = (expr: ts.Expression, member: string): boolean => {
  const cur = unwrapExpr(expr);
  return (
    ts.isPropertyAccessExpression(cur) &&
    ts.isIdentifier(cur.expression) &&
    cur.expression.text === "process" &&
    cur.name.text === member
  );
};

const isProcessEnvTarget = (expr: ts.Expression): boolean => {
  const cur = unwrapExpr(expr);
  if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) {
    return isProcessMember(cur.expression, "env");
  }
  return false;
};

const isAssignmentOperator = (kind: ts.SyntaxKind): boolean =>
  kind === ts.SyntaxKind.EqualsToken ||
  kind === ts.SyntaxKind.PlusEqualsToken ||
  kind === ts.SyntaxKind.MinusEqualsToken ||
  kind === ts.SyntaxKind.BarBarEqualsToken ||
  kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
  kind === ts.SyntaxKind.QuestionQuestionEqualsToken;

const directCallHazard = (node: ts.CallExpression): string | undefined => {
  const callee = unwrapExpr(node.expression);
  if (ts.isIdentifier(callee) && FAILPOINT_CALLS.has(callee.text)) {
    return `${callee.text}()`;
  }
  if (!ts.isPropertyAccessExpression(callee)) {
    return undefined;
  }
  const obj = unwrapExpr(callee.expression);
  const method = callee.name.text;
  if (ts.isIdentifier(obj) && obj.text === "process") {
    return PROCESS_GLOBAL_METHODS.has(method)
      ? `process.${method}()`
      : undefined;
  }
  if (ts.isIdentifier(obj) && obj.text === "vi") {
    if (VI_GLOBAL_METHODS.has(method)) {
      return `vi.${method}()`;
    }
    if (method === "spyOn") {
      const firstArg = node.arguments[0];
      if (
        firstArg !== undefined &&
        ts.isIdentifier(unwrapExpr(firstArg)) &&
        (unwrapExpr(firstArg) as ts.Identifier).text === "process"
      ) {
        return "vi.spyOn(process, ...)";
      }
    }
  }
  return undefined;
};

const directNodeHazard = (node: ts.Node): string | undefined => {
  if (ts.isCallExpression(node)) {
    return directCallHazard(node);
  }
  if (
    ts.isBinaryExpression(node) &&
    isAssignmentOperator(node.operatorToken.kind)
  ) {
    if (isProcessEnvTarget(node.left)) {
      return "process.env mutation";
    }
    if (isProcessMember(node.left, "exitCode")) {
      return "process.exitCode mutation";
    }
  }
  if (ts.isDeleteExpression(node) && isProcessEnvTarget(node.expression)) {
    return "delete process.env";
  }
  return undefined;
};

const firstDirectHazardInSubtree = (root: ts.Node): string | undefined => {
  let found: string | undefined;
  const visit = (node: ts.Node) => {
    if (found !== undefined) {
      return;
    }
    found = directNodeHazard(node);
    if (found === undefined) {
      ts.forEachChild(node, visit);
    }
  };
  visit(root);
  return found;
};

const recordStatementHelperHazards = (
  stmt: ts.Statement,
  helpers: Map<string, string>
): void => {
  if (ts.isFunctionDeclaration(stmt) && stmt.name !== undefined) {
    const hazard = firstDirectHazardInSubtree(stmt);
    if (hazard !== undefined) {
      helpers.set(stmt.name.text, hazard);
    }
    return;
  }
  if (!ts.isVariableStatement(stmt)) {
    return;
  }
  for (const decl of stmt.declarationList.declarations) {
    if (!ts.isIdentifier(decl.name) || decl.initializer === undefined) {
      continue;
    }
    const hazard = firstDirectHazardInSubtree(decl.initializer);
    if (hazard !== undefined) {
      helpers.set(decl.name.text, hazard);
    }
  }
};

const collectHelperHazards = (
  sf: ts.SourceFile
): ReadonlyMap<string, string> => {
  const helpers = new Map<string, string>();
  for (const stmt of sf.statements) {
    recordStatementHelperHazards(stmt, helpers);
  }
  return helpers;
};

const nextConcurrencyForCall = (
  node: ts.CallExpression,
  current: boolean
): boolean => {
  const { modifiers } = analyzeCalleeChain(node.expression);
  let next = current;
  if (modifiers.includes("concurrent")) {
    next = true;
  }
  if (modifiers.includes("sequential")) {
    next = false;
  }
  for (const arg of node.arguments) {
    const unwrapped = unwrapExpr(arg);
    if (ts.isObjectLiteralExpression(unwrapped)) {
      const explicit = booleanPropertyValue(unwrapped, "concurrent");
      if (explicit !== undefined) {
        next = explicit;
      }
    }
  }
  return next;
};

const hazardForNode = (
  node: ts.Node,
  helperHazards: ReadonlyMap<string, string>
): string | undefined => {
  const direct = directNodeHazard(node);
  if (direct !== undefined) {
    return direct;
  }
  if (ts.isIdentifier(node)) {
    const helperHazard = helperHazards.get(node.text);
    return helperHazard === undefined
      ? undefined
      : `${node.text} (${helperHazard})`;
  }
  return undefined;
};

const childScopeForVitestCall = (
  node: ts.CallExpression,
  concurrent: boolean
): boolean | undefined => {
  const { root } = analyzeCalleeChain(node.expression);
  if (root === undefined) {
    return undefined;
  }
  if (VITEST_SUITE_OR_TEST_ROOTS.has(root)) {
    return nextConcurrencyForCall(node, concurrent);
  }
  return VITEST_HOOK_ROOTS.has(root) ? concurrent : undefined;
};

/**
 * Parses `sourceText` with the TypeScript AST and returns every process-global
 * state probe or mutation executed inside an active concurrent Vitest scope.
 */
export const findUnisolatedProcessGlobalTests = (
  sourceText: string,
  options: {
    readonly defaultConcurrent: boolean;
    readonly fileName?: string;
  }
): readonly UnisolatedProcessGlobalFinding[] => {
  const fileName = options.fileName ?? "sample.test.ts";
  const sf = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const helperHazards = collectHelperHazards(sf);
  const seen = new Set<string>();
  const findings: UnisolatedProcessGlobalFinding[] = [];
  const record = (node: ts.Node, hazard: string) => {
    const line = lineNumberOf(sf, node);
    const key = `${line}:${hazard}`;
    if (!seen.has(key)) {
      seen.add(key);
      findings.push({ hazard, line });
    }
  };

  const visit = (node: ts.Node, inTestBody: boolean, concurrent: boolean) => {
    if (ts.isCallExpression(node)) {
      const childConcurrent = childScopeForVitestCall(node, concurrent);
      if (childConcurrent !== undefined) {
        for (const arg of node.arguments) {
          visit(arg, true, childConcurrent);
        }
        return;
      }
    }

    if (inTestBody && concurrent) {
      const hazard = hazardForNode(node, helperHazards);
      if (hazard !== undefined) {
        record(node, hazard);
      }
    }
    ts.forEachChild(node, (child) => visit(child, inTestBody, concurrent));
  };

  visit(sf, false, options.defaultConcurrent);
  return findings.sort(
    (a, b) => a.line - b.line || a.hazard.localeCompare(b.hazard)
  );
};

const walkTestFiles = (dir: string, out: string[]): void => {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name.startsWith(".")
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTestFiles(full, out);
    } else if (TEST_FILE_RE.test(entry.name)) {
      out.push(full);
    }
  }
};

export const unisolatedProcessGlobalTestExtension: PolicyExtensionSpec = {
  collectAtoms: (
    repoRoot: string,
    workspacePkgs: readonly WorkspacePackageLike[]
  ): readonly unknown[] => {
    const atoms: unknown[] = [];
    for (const pkg of workspacePkgs) {
      const pkgRoot = join(repoRoot, pkg.dir);
      const vitestConfigPath = join(pkgRoot, "vitest.config.ts");
      const defaultConcurrent =
        existsSync(vitestConfigPath) &&
        vitestConfigEnablesConcurrency(readFileSync(vitestConfigPath, "utf8"));
      const testFiles: string[] = [];
      walkTestFiles(join(pkgRoot, "src"), testFiles);
      for (const file of testFiles) {
        const rel = relative(repoRoot, file).split("\\").join("/");
        const findings = findUnisolatedProcessGlobalTests(
          readFileSync(file, "utf8"),
          { defaultConcurrent, fileName: rel }
        );
        for (const hit of findings) {
          atoms.push([
            "unisolated_process_global_test",
            ["quote", rel],
            ["quote", `line ${hit.line}: ${hit.hazard}`],
          ]);
        }
      }
    }
    return atoms;
  },
  formatHint: (violation: PolicyViolationHintInput): string | undefined =>
    violation.kind === "unisolated-process-global-test"
      ? `isolate tests using process-global state with { concurrent: false } on the enclosing describe/it in ${violation.subject} (${violation.detail})`
      : undefined,
  name: "unisolated-process-global-test",
};
