/** Audit every production file, including defaults untouched by a proposed diff. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createSourceFile,
  forEachChild,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isParameter,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isVariableDeclaration,
  type Node,
  NodeFlags,
  ScriptTarget,
  type SourceFile,
  SyntaxKind,
} from "typescript";
import type { PolicyExtensionSpec } from "./types.ts";

const clockName = /(?:timeout|deadline|timeLimit|stallMs|idleMs)/i;
const limitName =
  /(?:^|[._])(?:max[A-Z_]|MAX_|(?:[a-zA-Z_]*)(?:[bB]udget|BUDGET|[lL]imit|LIMIT|[tT]hreshold|THRESHOLD|[iI]ntervalMs)$)/;
const sourceDir = "packages/factory/src";
export const factoryLimitSites = (
  file: string,
  source: string | SourceFile,
  observe?: (kind: string, node: Node) => void
): unknown[][] => {
  const ast =
    typeof source === "string"
      ? createSourceFile(file, source, ScriptTarget.Latest, true)
      : source;
  const findings: unknown[][] = [];
  const report = (node: Node, kind = "factory_limit_site") => {
    observe?.(kind, node);
    findings.push([kind, ["quote", file], ["quote", node.getText(ast)]]);
  };
  const visit = (n: Node): void => {
    if (isCallExpression(n)) {
      const call = n.expression.getText(ast);
      if (/(?:^|\.)(?:setTimeout|setInterval|timeout)$/.test(call)) {
        const bypass =
          /(?:\.kill|\.abort|\bcancel|\bstop|\bexpire|\breject|\bfinish)\b/.test(
            n.getText(ast)
          ) ||
          /\/(?:acp-client|harness|bench-runner|factory-exec|factory-orchestrator)\.ts$/.test(
            file
          );
        report(n, bypass ? "implicit_worker_deadline" : "factory_limit_site");
      }
    }
    if (
      isBinaryExpression(n) &&
      (n.operatorToken.kind === SyntaxKind.QuestionQuestionToken ||
        n.operatorToken.kind === SyntaxKind.BarBarToken)
    ) {
      const key = n.left.getText(ast);
      if (clockName.test(key) && n.right.kind !== SyntaxKind.NullKeyword) {
        report(n, "implicit_worker_deadline");
      } else if (limitName.test(key) && /^\d/.test(n.right.getText(ast))) {
        report(n);
      }
    }
    if (
      (isVariableDeclaration(n) ||
        isBindingElement(n) ||
        isParameter(n) ||
        isPropertyAssignment(n)) &&
      n.initializer
    ) {
      const name = n.name.getText(ast).replaceAll(/["']/g, "");
      const value = n.initializer.getText(ast);
      if (name === "timeout") {
        report(n);
      } else if (
        clockName.test(name) &&
        !(
          isPropertyAccessExpression(n.initializer) &&
          n.initializer.name.text === name
        ) &&
        (isParameter(n) ||
          isBindingElement(n) ||
          isPropertyAssignment(n) ||
          /\d|\?|\|\||DEFAULT/i.test(value))
      ) {
        report(n, "implicit_worker_deadline");
      } else if (
        limitName.test(name) &&
        (!isVariableDeclaration(n) ||
          (n.parent.flags & NodeFlags.Const) !== 0) &&
        /^(?:[\d_]+|\d[\d_ ]*\*.+)$/.test(value)
      ) {
        report(n);
      }
    }
    forEachChild(n, visit);
  };
  visit(ast);
  return findings;
};

export const factoryLimitsExtension: PolicyExtensionSpec = {
  name: "factory-limits",
  collectAtoms: (root) => {
    const dir = join(root, sourceDir);
    if (!existsSync(dir)) {
      return [];
    }
    const atoms: unknown[][] = [];
    for (const entry of readdirSync(dir, {
      recursive: true,
      encoding: "utf8",
    }).sort()) {
      const file = entry.replaceAll("\\", "/");
      if (
        !file.endsWith(".ts") ||
        file.endsWith(".test.ts") ||
        file.startsWith("tests/")
      ) {
        continue;
      }
      atoms.push(
        ...factoryLimitSites(
          `${sourceDir}/${file}`,
          readFileSync(join(dir, file), "utf8")
        )
      );
    }
    for (const name of ["worker-clock", "judgment"]) {
      const program = `${sourceDir}/lion/${name}.json`;
      if (!existsSync(join(root, program))) {
        continue;
      }
      const visit = (v: unknown): void => {
        if (Array.isArray(v)) {
          if (
            (name === "worker-clock" || v[0] === "allowance") &&
            v.some((item) => typeof item === "number")
          ) {
            atoms.push([
              "factory_limit_site",
              ["quote", program],
              ["quote", JSON.stringify(v)],
            ]);
          }
          for (const child of v) {
            visit(child);
          }
        } else if (v && typeof v === "object") {
          for (const child of Object.values(v)) {
            visit(child);
          }
        }
      };
      visit(JSON.parse(readFileSync(join(root, program), "utf8")));
    }
    return atoms;
  },
};
