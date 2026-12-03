/**
 * Modular AST-based policy extension banning unscaled numeric Vitest test and
 * hook timeouts (`>= 1000`ms) in workspace test files. Raw numeric timeouts
 * silently override `vitest.shared.ts`'s host-load and `LION_TRACE_TIMEOUT_SCALE`
 * scaling, causing flaky timeouts under V8 reach tracing or concurrent worktrees.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import type {
  PolicyExtensionSpec,
  PolicyViolationHintInput,
  WorkspacePackageLike,
} from "./types.ts";

/** Threshold below which explicit tiny timeouts (e.g. testing timeout errors) remain allowed. */
export const MIN_UNSCALED_TEST_TIMEOUT_MS = 1000;

const VITEST_CALL_ROOTS = new Set([
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
  "describe",
  "it",
  "test",
]);

const TEST_FILE_RE = /\.test\.tsx?$/;

export interface UnscaledTestTimeoutFinding {
  readonly line: number;
  readonly ms: number;
  readonly snippet: string;
}

interface OptionConstInfo {
  readonly line: number;
  readonly ms: number;
}

const lineNumberOf = (sf: ts.SourceFile, node: ts.Node): number =>
  sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

const unwrapExpression = (expr: ts.Expression): ts.Expression => {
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

const evalStaticNumber = (
  rawExpr: ts.Expression,
  numericConsts: ReadonlyMap<string, number>
): number | undefined => {
  const expr = unwrapExpression(rawExpr);
  if (ts.isNumericLiteral(expr)) {
    const val = Number(expr.text);
    return Number.isFinite(val) ? val : undefined;
  }
  if (ts.isIdentifier(expr)) {
    return numericConsts.get(expr.text);
  }
  if (
    ts.isPrefixUnaryExpression(expr) &&
    expr.operator === ts.SyntaxKind.PlusToken
  ) {
    return evalStaticNumber(expr.operand, numericConsts);
  }
  if (ts.isBinaryExpression(expr)) {
    const left = evalStaticNumber(expr.left, numericConsts);
    const right = evalStaticNumber(expr.right, numericConsts);
    if (left === undefined || right === undefined) {
      return undefined;
    }
    switch (expr.operatorToken.kind) {
      case ts.SyntaxKind.AsteriskToken:
        return left * right;
      case ts.SyntaxKind.PlusToken:
        return left + right;
      case ts.SyntaxKind.MinusToken:
        return left - right;
      case ts.SyntaxKind.SlashToken:
        return right === 0 ? undefined : left / right;
      default:
        return undefined;
    }
  }
  return undefined;
};

const vitestCallRoot = (rawExpr: ts.Expression): string | undefined => {
  let cur: ts.Expression = unwrapExpression(rawExpr);
  while (true) {
    if (ts.isIdentifier(cur)) {
      return VITEST_CALL_ROOTS.has(cur.text) ? cur.text : undefined;
    }
    if (ts.isPropertyAccessExpression(cur)) {
      cur = unwrapExpression(cur.expression);
      continue;
    }
    if (ts.isCallExpression(cur)) {
      cur = unwrapExpression(cur.expression);
      continue;
    }
    return undefined;
  }
};

const propertyNameText = (name: ts.PropertyName): string | undefined => {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
    return name.text;
  }
  return undefined;
};

const timeoutFromDirectProperty = (
  prop: ts.ObjectLiteralElementLike,
  sf: ts.SourceFile,
  numericConsts: ReadonlyMap<string, number>
): OptionConstInfo | "none" | "scaled" => {
  if (ts.isPropertyAssignment(prop)) {
    if (propertyNameText(prop.name) !== "timeout") {
      return "none";
    }
    const ms = evalStaticNumber(prop.initializer, numericConsts);
    return ms !== undefined && ms >= MIN_UNSCALED_TEST_TIMEOUT_MS
      ? { line: lineNumberOf(sf, prop), ms }
      : "scaled";
  }
  if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === "timeout") {
    const ms = numericConsts.get("timeout");
    return ms !== undefined && ms >= MIN_UNSCALED_TEST_TIMEOUT_MS
      ? { line: lineNumberOf(sf, prop), ms }
      : "scaled";
  }
  return "none";
};

const findObjectLiteralTimeout = (
  obj: ts.ObjectLiteralExpression,
  sf: ts.SourceFile,
  numericConsts: ReadonlyMap<string, number>,
  optionConsts: ReadonlyMap<string, OptionConstInfo>
): OptionConstInfo | undefined => {
  let spreadHit: OptionConstInfo | undefined;
  for (const prop of obj.properties) {
    const direct = timeoutFromDirectProperty(prop, sf, numericConsts);
    if (direct === "scaled") {
      return undefined;
    }
    if (direct !== "none") {
      return direct;
    }
    if (ts.isSpreadAssignment(prop)) {
      const target = unwrapExpression(prop.expression);
      if (ts.isIdentifier(target)) {
        spreadHit = optionConsts.get(target.text) ?? spreadHit;
      }
    }
  }
  return spreadHit;
};

const collectConstBindings = (
  sf: ts.SourceFile
): {
  readonly numericConsts: ReadonlyMap<string, number>;
  readonly optionConsts: ReadonlyMap<string, OptionConstInfo>;
} => {
  const numericConsts = new Map<string, number>();
  const optionConsts = new Map<string, OptionConstInfo>();
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined
    ) {
      const init = unwrapExpression(node.initializer);
      const num = evalStaticNumber(init, numericConsts);
      if (num !== undefined) {
        numericConsts.set(node.name.text, num);
      } else if (ts.isObjectLiteralExpression(init)) {
        const opt = findObjectLiteralTimeout(
          init,
          sf,
          numericConsts,
          optionConsts
        );
        if (opt !== undefined) {
          optionConsts.set(node.name.text, opt);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { numericConsts, optionConsts };
};

const inspectVitestCallArg = (
  arg: ts.Expression,
  root: string,
  sf: ts.SourceFile,
  numericConsts: ReadonlyMap<string, number>,
  optionConsts: ReadonlyMap<string, OptionConstInfo>
): UnscaledTestTimeoutFinding | undefined => {
  const unwrapped = unwrapExpression(arg);
  const directMs = evalStaticNumber(unwrapped, numericConsts);
  if (directMs !== undefined && directMs >= MIN_UNSCALED_TEST_TIMEOUT_MS) {
    return {
      line: lineNumberOf(sf, unwrapped),
      ms: directMs,
      snippet: `${root}(..., ${directMs})`,
    };
  }
  if (ts.isObjectLiteralExpression(unwrapped)) {
    const hit = findObjectLiteralTimeout(
      unwrapped,
      sf,
      numericConsts,
      optionConsts
    );
    return hit === undefined
      ? undefined
      : { line: hit.line, ms: hit.ms, snippet: `timeout: ${hit.ms}` };
  }
  if (ts.isIdentifier(unwrapped)) {
    const hit = optionConsts.get(unwrapped.text);
    return hit === undefined
      ? undefined
      : {
          line: hit.line,
          ms: hit.ms,
          snippet: `${unwrapped.text} (timeout: ${hit.ms})`,
        };
  }
  return undefined;
};

/**
 * Parses `sourceText` with the TypeScript AST and returns every unscaled raw
 * numeric Vitest test or hook timeout (`>= 1000`ms), ignoring non-Vitest APIs
 * (such as Playwright `waitForFunction` or `spawnSync` timeout options) and
 * scaled timeout helper calls (`scaledTestTimeoutMs`, `loadScaledTimeout`, etc.).
 */
export const findUnscaledTestTimeouts = (
  sourceText: string,
  fileName = "sample.test.ts"
): readonly UnscaledTestTimeoutFinding[] => {
  const sf = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const { numericConsts, optionConsts } = collectConstBindings(sf);
  const seen = new Set<string>();
  const findings: UnscaledTestTimeoutFinding[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const root = vitestCallRoot(node.expression);
      if (root !== undefined) {
        for (const arg of node.arguments) {
          const hit = inspectVitestCallArg(
            arg,
            root,
            sf,
            numericConsts,
            optionConsts
          );
          if (hit !== undefined) {
            const key = `${hit.line}:${hit.ms}`;
            if (!seen.has(key)) {
              seen.add(key);
              findings.push(hit);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings.sort(
    (a, b) => a.line - b.line || a.snippet.localeCompare(b.snippet)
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

export const unscaledTestTimeoutExtension: PolicyExtensionSpec = {
  collectAtoms: (
    repoRoot: string,
    workspacePkgs: readonly WorkspacePackageLike[]
  ): readonly unknown[] => {
    const testFiles: string[] = [];
    for (const pkg of workspacePkgs) {
      walkTestFiles(join(repoRoot, pkg.dir, "src"), testFiles);
    }
    const atoms: unknown[] = [];
    for (const file of testFiles) {
      const rel = relative(repoRoot, file).split("\\").join("/");
      const findings = findUnscaledTestTimeouts(
        readFileSync(file, "utf8"),
        rel
      );
      for (const hit of findings) {
        atoms.push([
          "unscaled_test_timeout",
          ["quote", rel],
          ["quote", `line ${hit.line}: ${hit.snippet}`],
        ]);
      }
    }
    return atoms;
  },
  formatHint: (violation: PolicyViolationHintInput): string | undefined =>
    violation.kind === "unscaled-test-timeout"
      ? `remove redundant timeout <= 120_000 (vitest.shared.ts already scales testTimeout) or wrap in scaledTestTimeoutMs(...) in ${violation.subject} (${violation.detail})`
      : undefined,
  name: "unscaled-test-timeout",
};
