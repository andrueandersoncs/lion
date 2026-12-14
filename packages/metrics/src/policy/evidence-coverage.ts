/** Inventory potentially lossy selection in verification and decision inputs across packages. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createSourceFile,
  forEachChild,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isVariableDeclaration,
  type Node,
  ScriptTarget,
  type SourceFile,
  SyntaxKind,
} from "typescript";
import type { PolicyExtensionSpec } from "./types.ts";

const evidence =
  /(?:audit|patch|diff|evidence|proof|mandatory|intent|ledger|prompt|skill|findings?|verdict|witness|mutations?|candidates?|decisions?|review|obligation)/i;
const bound = /(?:max|limit|cap|budget|remaining|chars|bytes|count|threshold)/i;
export const evidenceSites = (
  file: string,
  source: string | SourceFile,
  observe?: (kind: string, node: Node) => void
): unknown[][] => {
  const tree =
    typeof source === "string"
      ? createSourceFile(file, source, ScriptTarget.Latest, true)
      : source;
  const rows: unknown[][] = [];
  const report = (node: Node, kind = "evidence_selection") => {
    observe?.(kind, node);
    rows.push([kind, ["quote", file], ["quote", node.getText(tree)]]);
  };
  const visit = (n: Node): void => {
    if (
      isCallExpression(n) &&
      isPropertyAccessExpression(n.expression) &&
      /^(slice|substr|substring|splice|subarray|take|takeRight)$/.test(
        n.expression.name.text
      )
    ) {
      const first = n.arguments[0]?.getText(tree) ?? "";
      const last = n.arguments[1]?.getText(tree);
      const target = n.expression.expression.getText(tree);
      const cutoff = last ?? first;
      const prefix =
        (first === "0" && last !== undefined) ||
        first.startsWith("-") ||
        n.expression.name.text.startsWith("take");
      if (
        prefix &&
        (/^-?\d[\d_]*$/.test(cutoff) ||
          bound.test(cutoff) ||
          evidence.test(target)) &&
        (evidence.test(target) ||
          evidence.test(cutoff) ||
          evidence.test(file) ||
          evidence.test(n.parent.getText(tree)))
      ) {
        report(n);
      }
    }
    if (
      isConditionalExpression(n) &&
      /\.ok\b|\.status\b/.test(n.condition.getText(tree)) &&
      /\.stdout\b/.test(n.getText(tree)) &&
      [n.whenTrue, n.whenFalse].some((branch) =>
        /^(?:""|' '|''|\[\])$/.test(branch.getText(tree))
      )
    ) {
      report(n, "missing_evidence_as_empty");
    }
    if (
      isBinaryExpression(n) &&
      n.operatorToken.kind === SyntaxKind.EqualsToken &&
      n.right.kind === SyntaxKind.TrueKeyword &&
      /truncated$/i.test(n.left.getText(tree))
    ) {
      report(n);
    }
    if (
      (isPropertyAssignment(n) || isVariableDeclaration(n)) &&
      n.initializer
    ) {
      const key = n.name.getText(tree);
      if (
        (evidence.test(key) &&
          /(max|budget|limit|cap|chars|bytes)/i.test(key) &&
          /^\d/.test(n.initializer.getText(tree))) ||
        (/truncated$/i.test(key) &&
          n.initializer.kind === SyntaxKind.TrueKeyword)
      ) {
        report(n);
      }
    }
    forEachChild(n, visit);
  };
  visit(tree);
  return rows;
};
export const evidenceCoverageExtension: PolicyExtensionSpec = {
  name: "evidence-coverage",
  collectAtoms: (root) => {
    const rows: unknown[][] = [];
    const visit = (directory: string) => {
      for (const item of readdirSync(join(root, directory), {
        withFileTypes: true,
      })) {
        const path = `${directory}/${item.name}`;
        if (item.isDirectory()) {
          if (
            ![
              ".output",
              ".vite",
              ".vinxi",
              "node_modules",
              "dist",
              "build",
              "coverage",
              ".turbo",
              "tests",
              "__tests__",
              "fixtures",
              ".cache",
              ".git",
            ].includes(item.name)
          ) {
            visit(path);
          }
        } else if (
          item.isFile() &&
          /\.[cm]?[jt]sx?$/.test(path) &&
          !/(?:\.test|\.spec|\.d)\.[cm]?[jt]sx?$/.test(path)
        ) {
          const text = readFileSync(join(root, path), "utf8");
          if (
            /\.(?:slice|substr|splice|subarray|take|stdout)|truncated/i.test(
              text
            ) ||
            (bound.test(text) && evidence.test(text))
          ) {
            rows.push(...evidenceSites(path, text));
          }
        }
      }
    };
    if (existsSync(join(root, "packages"))) {
      visit("packages");
    }
    return rows;
  },
};
