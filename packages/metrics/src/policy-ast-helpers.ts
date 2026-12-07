// Generated from specs/metrics/policy-ast-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Shared TypeScript AST and test-file walking helpers used across modular policy extensions.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { canHaveModifiers, type Expression, getModifiers, isAsExpression, isIdentifier, isNumericLiteral, isParenthesizedExpression, isPropertyAssignment, isSatisfiesExpression, isStringLiteral, type Node, type PropertyName, type SourceFile, SyntaxKind } from "typescript";
import { getDefaultRepoScanContext, walkAstNodes } from "./repo-scan-context.ts";

const TEST_FILE_RE = /\.test\.tsx?$/;

/** Strips wrapping parentheses, `as` assertions, and `satisfies` assertions from a TypeScript AST expression. */
export const unwrapExpr = (expr: Expression): Expression => {
  let cur: Expression = expr;
  while (isParenthesizedExpression(cur) || isAsExpression(cur) || isSatisfiesExpression(cur)) {
    cur = cur.expression;
  }
  return cur;
};

/** Returns true iff a TypeScript AST node carries an `export` modifier. */
export const hasExportModifier = (node: Node): boolean => {
  if (!(canHaveModifiers(node))) {
    return false;
  }
  const mods = getModifiers(node);
  if (mods === undefined) {
    return false;
  }
  return mods.some(((m) => m.kind === SyntaxKind.ExportKeyword));
};

/** Returns the 1-based source line number of a TypeScript AST node. */
export const lineNumberOf = (sf: SourceFile, node: Node): number =>
  (sf.getLineAndCharacterOfPosition(node.getStart(sf))).line + 1;

/** Returns the property name text for identifier or string-literal property names. */
export const propNameText = (name: PropertyName): string | undefined =>
  isIdentifier(name) || isStringLiteral(name) ? name.text : undefined;

/** Recursively collects sorted `.test.ts` / `.test.tsx` file paths under `dir` into `out`. */
export const walkTestFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  const entries = (readdirSync(dir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)));
  for (const entry of entries) {
    {
      const name = entry.name;
      if ((name === "node_modules") || (name === "dist") || name.startsWith(".")) {
        continue;
      }
      const full = join(dir, name);
      if (entry.isDirectory()) {
        walkTestFiles(full, out);
      } else if (TEST_FILE_RE.test(name)) {
        out.push(full);
      }
    }
  }
};

/** Finds raw numeric literal `timeout: <ms>` property assignments >= minMs using the TypeScript AST (immune to comments, strings, and scaled helper calls). */
export const findNumericTimeoutProperties = (sourceText: string, minMs: number): readonly { readonly line: number; readonly ms: number }[] => {
  const ctx = getDefaultRepoScanContext(".");
  const sf = ctx.parseSourceText("timeout-scan.test.ts", sourceText);
  const hits = [] as { readonly line: number; readonly ms: number }[];
  walkAstNodes(sf, ((node: Node) => {
  if (isPropertyAssignment(node) && (propNameText(node.name) === "timeout")) {
    const init = unwrapExpr(node.initializer);
    if (isNumericLiteral(init)) {
      const ms = Number(init.text);
      if (Number.isFinite(ms) && (ms >= minMs)) {
        hits.push({ "line": lineNumberOf(sf, node), ms });
      }
    }
  }
}));
  return hits.sort(((a, b) => a.line - b.line));
};
