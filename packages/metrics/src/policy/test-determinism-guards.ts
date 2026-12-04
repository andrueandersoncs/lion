// Generated from specs/metrics/policy-test-determinism-guards.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular AST policy extension catching invalid @effect/vitest { numRuns } options on it.prop/it.effect.prop and standalone fixed setTimeout sleeps (>= 25ms) outside polling loops in workspace tests.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createSourceFile, forEachChild, isCallExpression, isDoStatement, isForInStatement, isForOfStatement, isForStatement, isIdentifier, isNumericLiteral, isObjectLiteralExpression, isPropertyAccessExpression, isPropertyAssignment, isStringLiteral, isWhileStatement, type Node, type ObjectLiteralExpression, ScriptKind, ScriptTarget, type SourceFile } from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface TestDeterminismFinding {
  readonly detail: string;
  readonly kind: "invalid-prop-numruns" | "unbounded-test-sleep";
  readonly line: number;
}

export const MIN_STANDALONE_TEST_SLEEP_MS: number = 25;

const TEST_FILE_RE: RegExp = /\.test\.tsx?$/;

const lineOf = (sf: SourceFile, node: Node): number => {
  return (sf.getLineAndCharacterOfPosition(node.getStart(sf))).line + 1;
};

const isPropCallExpression = (expr: Node): boolean => {
  if (!(isPropertyAccessExpression(expr))) {
    return false;
  }
  if (expr.name.text !== "prop") {
    return false;
  }
  let cur = expr.expression as Node;
  while (isPropertyAccessExpression(cur)) {
    cur = cur.expression;
  }
  return isIdentifier(cur) && ((cur.text === "it") || (cur.text === "test"));
};

const findNumRunsLine = (sf: SourceFile, obj: ObjectLiteralExpression): number | undefined => {
  for (const prop of obj.properties) {
    if (isPropertyAssignment(prop)) {
      {
        const propName = prop.name;
        const key = isIdentifier(propName) || isStringLiteral(propName) ? propName.text : "";
        if (key === "numRuns") {
          return lineOf(sf, prop);
        }
        if (((key === "arbitrary") || (key === "fastCheck")) && isObjectLiteralExpression(prop.initializer)) {
          {
            const nested = findNumRunsLine(sf, prop.initializer);
            if (nested !== undefined) {
              return nested;
            }
          }
        }
      }
    }
  }
  return undefined;
};

/** Audits a workspace test file AST for invalid @effect/vitest { numRuns } options and standalone >= 25ms setTimeout sleeps outside polling loops. */
export const auditTestDeterminismSource = (relPath: string, sourceText: string): readonly TestDeterminismFinding[] => {
  const sf = createSourceFile(relPath, sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  const findings = [] as TestDeterminismFinding[];
  const stack = [{ "inLoop": false, "node": (sf as Node) }] as { readonly inLoop: boolean; readonly node: Node }[];
  while (stack.length > 0) {
    {
      const frame = stack.pop();
      if (frame === undefined) {
        continue;
      }
      const node = frame.node;
      const nextInLoop = frame.inLoop || isWhileStatement(node) || isForStatement(node) || isDoStatement(node) || isForOfStatement(node) || isForInStatement(node);
      if (isCallExpression(node)) {
        {
          const expr = node.expression;
          if (isPropCallExpression(expr)) {
            for (const arg of node.arguments) {
              if (isObjectLiteralExpression(arg)) {
                {
                  const badLine = findNumRunsLine(sf, arg);
                  if (badLine !== undefined) {
                    findings.push({ "detail": `line ${badLine}: invalid @effect/vitest option \`numRuns\` (use \`{ arbitrary: { runs: N } }\`)`, "kind": "invalid-prop-numruns", "line": badLine });
                  }
                }
              }
            }
          }
          if (!(nextInLoop) && isIdentifier(expr) && (expr.text === "setTimeout") && (node.arguments.length >= 2)) {
            {
              const delayArg = node.arguments[1];
              if ((delayArg !== undefined) && isNumericLiteral(delayArg)) {
                {
                  const ms = Number(delayArg.text);
                  if (ms >= MIN_STANDALONE_TEST_SLEEP_MS) {
                    {
                      const ln = lineOf(sf, node);
                      findings.push({ "detail": `line ${ln}: standalone setTimeout(${ms}ms) sleep outside polling loop`, "kind": "unbounded-test-sleep", "line": ln });
                    }
                  }
                }
              }
            }
          }
        }
      }
      forEachChild(node, ((child: Node) => {
  stack.push({ "inLoop": nextInLoop, "node": child });
}));
    }
  }
  findings.sort(((a: TestDeterminismFinding, b: TestDeterminismFinding) => a.line !== b.line ? (a.line - b.line) : a.kind.localeCompare(b.kind)));
  return findings;
};

const walkTestFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      const name = entry.name;
      if ((name === "node_modules") || (name === "dist") || (name === ".turbo")) {
        continue;
      }
      const full = join(dir, name);
      if (entry.isDirectory()) {
        walkTestFiles(full, out);
      }
      if (entry.isFile() && TEST_FILE_RE.test(name)) {
        out.push(full);
      }
    }
  }
};

export const collectTestDeterminismGuardsAtoms = (repoRoot: string): readonly unknown[] => {
  const pkgDir = join(repoRoot, "packages");
  const files = [] as string[];
  walkTestFiles(pkgDir, files);
  files.sort();
  const atoms = [] as unknown[];
  for (const filePath of files) {
    {
      const relPath = (relative(repoRoot, filePath)).replaceAll("\\", "/");
      const text = readFileSync(filePath, "utf8");
      const findings = auditTestDeterminismSource(relPath, text);
      for (const f of findings) {
        atoms.push([(f.kind === "invalid-prop-numruns" ? "invalid_prop_numruns" : "unbounded_test_sleep"), ["quote", relPath], ["quote", f.detail]]);
      }
    }
  }
  return atoms;
};

const formatTestDeterminismGuardsHint = (violation: PolicyViolationHintInput): string | undefined => {
  return violation.kind === "invalid-prop-numruns" ? `replace \`{ numRuns: N }\` with \`{ arbitrary: { runs: N } }\` in ${violation.subject} (${violation.detail})` : (violation.kind === "unbounded-test-sleep" ? `replace standalone fixed setTimeout sleep with a condition-based polling \`while\`/\`for\` waitUntil helper in ${violation.subject} (${violation.detail})` : undefined);
};

export const testDeterminismGuardsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectTestDeterminismGuardsAtoms(repoRoot)), "formatHint": formatTestDeterminismGuardsHint, "name": "test-determinism-guards" };
