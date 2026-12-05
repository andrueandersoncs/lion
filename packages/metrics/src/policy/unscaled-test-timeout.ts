// Generated from specs/metrics/policy-unscaled-test-timeout.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular AST-based policy extension banning unscaled numeric Vitest test and hook timeouts (`>= 1000`ms) in workspace test files. Raw numeric timeouts silently override `vitest.shared.ts`'s host-load and `LION_TRACE_TIMEOUT_SCALE` scaling, causing flaky timeouts under V8 reach tracing or concurrent worktrees.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { lineNumberOf, propNameText as propertyNameText, unwrapExpr as unwrapExpression, walkTestFiles } from "../policy-ast-helpers.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput, WorkspacePackageLike } from "./types.ts";
import { createSourceFile, type Expression, forEachChild, isBinaryExpression, isCallExpression, isIdentifier, isNumericLiteral, isObjectLiteralExpression, isPrefixUnaryExpression, isPropertyAccessExpression, isPropertyAssignment, isShorthandPropertyAssignment, isSpreadAssignment, isVariableDeclaration, type Node, type ObjectLiteralElementLike, type ObjectLiteralExpression, ScriptKind, ScriptTarget, type SourceFile, SyntaxKind } from "typescript";

export interface UnscaledTestTimeoutFinding {
  readonly line: number;
  readonly ms: number;
  readonly snippet: string;
}

interface OptionConstInfo {
  readonly line: number;
  readonly ms: number;
}

export const MIN_UNSCALED_TEST_TIMEOUT_MS = 1000;

const VITEST_CALL_ROOTS = new Set(["afterAll", "afterEach", "beforeAll", "beforeEach", "describe", "it", "test"]);

const evalStaticNumber = (rawExpr: Expression, numericConsts: ReadonlyMap<string, number>): number | undefined => {
  const expr = unwrapExpression(rawExpr);
  if (isNumericLiteral(expr)) {
    {
      const val = Number(expr.text);
      return Number.isFinite(val) ? val : undefined;
    }
  }
  if (isIdentifier(expr)) {
    {
      return numericConsts.get(expr.text);
    }
  }
  if (isPrefixUnaryExpression(expr) && (expr.operator === SyntaxKind.PlusToken)) {
    {
      return evalStaticNumber(expr.operand, numericConsts);
    }
  }
  if (isBinaryExpression(expr)) {
    {
      const left = evalStaticNumber(expr.left, numericConsts);
      const right = evalStaticNumber(expr.right, numericConsts);
      if ((left === undefined) || (right === undefined)) {
        {
          return undefined;
        }
      }
      return expr.operatorToken.kind === SyntaxKind.AsteriskToken ? (left * right) : (expr.operatorToken.kind === SyntaxKind.PlusToken ? (left + right) : (expr.operatorToken.kind === SyntaxKind.MinusToken ? (left - right) : (expr.operatorToken.kind === SyntaxKind.SlashToken ? (right === 0 ? undefined : (left / right)) : undefined)));
    }
  }
  return undefined;
};

const vitestCallRoot = (rawExpr: Expression): string | undefined => {
  let cur = unwrapExpression(rawExpr);
  while (true) {
    {
      if (isIdentifier(cur)) {
        {
          return VITEST_CALL_ROOTS.has(cur.text) ? cur.text : undefined;
        }
      }
      if (isPropertyAccessExpression(cur)) {
        {
          cur = unwrapExpression(cur.expression);
          continue;
        }
      }
      if (isCallExpression(cur)) {
        {
          cur = unwrapExpression(cur.expression);
          continue;
        }
      }
      return undefined;
    }
  }
};

const timeoutFromDirectProperty = (prop: ObjectLiteralElementLike, sf: SourceFile, numericConsts: ReadonlyMap<string, number>): OptionConstInfo | "none" | "scaled" => {
  if (isPropertyAssignment(prop)) {
    {
      if (propertyNameText(prop.name) !== "timeout") {
        {
          return "none";
        }
      }
      const ms = evalStaticNumber(prop.initializer, numericConsts);
      return (ms !== undefined) && (ms >= MIN_UNSCALED_TEST_TIMEOUT_MS) ? { "line": lineNumberOf(sf, prop), ms } : "scaled";
    }
  }
  if (isShorthandPropertyAssignment(prop) && (prop.name.text === "timeout")) {
    {
      const ms = numericConsts.get("timeout");
      return (ms !== undefined) && (ms >= MIN_UNSCALED_TEST_TIMEOUT_MS) ? { "line": lineNumberOf(sf, prop), ms } : "scaled";
    }
  }
  return "none";
};

const findObjectLiteralTimeout = (obj: ObjectLiteralExpression, sf: SourceFile, numericConsts: ReadonlyMap<string, number>, optionConsts: ReadonlyMap<string, OptionConstInfo>): OptionConstInfo | undefined => {
  let spreadHit: OptionConstInfo | undefined;
  for (const prop of obj.properties) {
    {
      const direct = timeoutFromDirectProperty(prop, sf, numericConsts);
      if (direct === "scaled") {
        {
          return undefined;
        }
      }
      if (direct !== "none") {
        {
          return direct;
        }
      }
      if (isSpreadAssignment(prop)) {
        {
          const target = unwrapExpression(prop.expression);
          if (isIdentifier(target)) {
            {
              spreadHit = optionConsts.get(target.text) ?? spreadHit;
            }
          }
        }
      }
    }
  }
  return spreadHit;
};

const collectConstBindings = (sf: SourceFile): {
  readonly numericConsts: ReadonlyMap<string, number>;
  readonly optionConsts: ReadonlyMap<string, OptionConstInfo>;
} => {
  const numericConsts = new Map<string, number>();
  const optionConsts = new Map<string, OptionConstInfo>();
  const visit = (node: Node): void => {
  if ((isVariableDeclaration(node) && isIdentifier(node.name)) && (node.initializer !== undefined)) {
    {
      const init = unwrapExpression(node.initializer);
      const num = evalStaticNumber(init, numericConsts);
      if (num !== undefined) {
        {
          numericConsts.set(node.name.text, num);
        }
      } else if (isObjectLiteralExpression(init)) {
        {
          const opt = findObjectLiteralTimeout(init, sf, numericConsts, optionConsts);
          if (opt !== undefined) {
            {
              optionConsts.set(node.name.text, opt);
            }
          }
        }
      }
    }
  }
  forEachChild(node, visit);
};
  visit(sf);
  return { numericConsts, optionConsts };
};

const inspectVitestCallArg = (arg: Expression, root: string, sf: SourceFile, numericConsts: ReadonlyMap<string, number>, optionConsts: ReadonlyMap<string, OptionConstInfo>): UnscaledTestTimeoutFinding | undefined => {
  const unwrapped = unwrapExpression(arg);
  const directMs = evalStaticNumber(unwrapped, numericConsts);
  if ((directMs !== undefined) && (directMs >= MIN_UNSCALED_TEST_TIMEOUT_MS)) {
    {
      return { "line": lineNumberOf(sf, unwrapped), "ms": directMs, "snippet": `${root}(..., ${directMs})` };
    }
  }
  if (isObjectLiteralExpression(unwrapped)) {
    {
      const hit = findObjectLiteralTimeout(unwrapped, sf, numericConsts, optionConsts);
      return hit === undefined ? undefined : { "line": hit.line, "ms": hit.ms, "snippet": `timeout: ${hit.ms}` };
    }
  }
  if (isIdentifier(unwrapped)) {
    {
      const hit = optionConsts.get(unwrapped.text);
      return hit === undefined ? undefined : { "line": hit.line, "ms": hit.ms, "snippet": `${unwrapped.text} (timeout: ${hit.ms})` };
    }
  }
  return undefined;
};

export const findUnscaledTestTimeouts = (sourceText: string, fileName: string = "\"sample.test.ts\""): readonly UnscaledTestTimeoutFinding[] => {
  const sf = createSourceFile(fileName, sourceText, ScriptTarget.Latest, true, (fileName.endsWith(".tsx") ? ScriptKind.TSX : ScriptKind.TS));
  const __d0 = collectConstBindings(sf);
  const numericConsts = __d0.numericConsts;
  const optionConsts = __d0.optionConsts;
  const seen = new Set<string>();
  const findings = [] as UnscaledTestTimeoutFinding[];
  const visit = (node: Node): void => {
  if (isCallExpression(node)) {
    {
      const root = vitestCallRoot(node.expression);
      if (root !== undefined) {
        {
          for (const arg of node.arguments) {
            {
              const hit = inspectVitestCallArg(arg, root, sf, numericConsts, optionConsts);
              if (hit !== undefined) {
                {
                  const key = `${hit.line}:${hit.ms}`;
                  if (!(seen.has(key))) {
                    {
                      seen.add(key);
                      findings.push(hit);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  forEachChild(node, visit);
};
  visit(sf);
  return findings.sort(((a, b) => (a.line - b.line) || a.snippet.localeCompare(b.snippet)));
};

export const unscaledTestTimeoutExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string, workspacePkgs: readonly WorkspacePackageLike[]) => {
  const testFiles = [] as string[];
  for (const pkg of workspacePkgs) {
    {
      walkTestFiles(join(repoRoot, pkg.dir, "src"), testFiles);
    }
  }
  const atoms = [] as unknown[];
  for (const file of testFiles) {
    {
      const rel = ((relative(repoRoot, file)).split("\\")).join("/");
      const findings = findUnscaledTestTimeouts(readFileSync(file, "utf8"), rel);
      for (const hit of findings) {
        {
          atoms.push(["unscaled_test_timeout", ["quote", rel], ["quote", `line ${hit.line}: ${hit.snippet}`]]);
        }
      }
    }
  }
  return atoms;
}), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "unscaled-test-timeout" ? `remove redundant timeout <= 120_000 (vitest.shared.ts already scales testTimeout) or wrap in scaledTestTimeoutMs(...) in ${violation.subject} (${violation.detail})` : undefined), "name": "unscaled-test-timeout" };
