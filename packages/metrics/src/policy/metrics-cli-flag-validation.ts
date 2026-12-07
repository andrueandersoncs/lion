// Generated from specs/metrics/policy-metrics-cli-flag-validation.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every packages/metrics/*.ts CLI entrypoint parses process.argv through readArguments (directly or via delegated src helper) and validates unknown flags via assertKnownFlags or unknownFlags.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSourceFile, forEachChild, isCallExpression, isIdentifier, isImportDeclaration, isPropertyAccessExpression, isStringLiteral, type Node, ScriptKind, ScriptTarget } from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface CliFlagValidationAudit {
  readonly file: string;
  readonly readsProcessArgv: boolean;
  readonly usesReadArguments: boolean;
  readonly validated: boolean;
}

/** Audits a metrics CLI entrypoint source to check whether it reads process.argv, calls readArguments, and validates unknown flags via assertKnownFlags or unknownFlags. */
export const auditCliFlagValidationSource = (relPath: string, sourceText: string): CliFlagValidationAudit => {
  const sf = createSourceFile(relPath, sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  let readsProcessArgv = false;
  let usesReadArguments = false;
  let validated = false;
  const stack = [sf] as Node[];
  while (stack.length > 0) {
    {
      const node = stack.pop();
      if (node === undefined) {
        continue;
      }
      if (isPropertyAccessExpression(node) && isIdentifier(node.expression) && (node.expression.text === "process") && (node.name.text === "argv")) {
        readsProcessArgv = true;
      }
      if (isCallExpression(node)) {
        {
          const expr = node.expression;
          const calleeName = isIdentifier(expr) ? expr.text : (isPropertyAccessExpression(expr) ? expr.name.text : "");
          if ((calleeName === "readArguments") || (calleeName === "runMetricsCli")) {
            usesReadArguments = true;
          }
          if ((calleeName === "assertKnownFlags") || (calleeName === "unknownFlags") || (calleeName === "runMetricsCli")) {
            validated = true;
          }
        }
      }
      forEachChild(node, ((child: Node) => {
  stack.push(child);
}));
    }
  }
  return { "file": relPath, readsProcessArgv, usesReadArguments, validated };
};

const auditDelegatedSrcImports = (metricsDir: string, relPath: string, sourceText: string): { readonly usesReadArguments: boolean; readonly validated: boolean } => {
  const sf = createSourceFile(relPath, sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  let usesReadArguments = false;
  let validated = false;
  for (const stmt of sf.statements) {
    {
      if (!(isImportDeclaration(stmt)) || !(isStringLiteral(stmt.moduleSpecifier))) {
        continue;
      }
      const spec = stmt.moduleSpecifier.text;
      if (!(spec.startsWith("./src/"))) {
        continue;
      }
      const depPath = join(metricsDir, spec);
      if (!(existsSync(depPath))) {
        continue;
      }
      const depAudit = auditCliFlagValidationSource(spec, readFileSync(depPath, "utf8"));
      if (depAudit.usesReadArguments) {
        usesReadArguments = true;
      }
      if (depAudit.validated) {
        validated = true;
      }
    }
  }
  return { usesReadArguments, validated };
};

export const collectMetricsCliFlagValidationAtoms = (repoRoot: string): readonly unknown[] => {
  const metricsDir = join(repoRoot, "packages/metrics");
  if (!(existsSync(metricsDir))) {
    return [];
  }
  const atoms = [] as unknown[];
  const entries = ((readdirSync(metricsDir, { "withFileTypes": true })).filter(((entry) => entry.isFile() && entry.name.endsWith(".ts") && !(entry.name.endsWith(".d.ts")) && (entry.name !== "vitest.config.ts")))).sort(((a, b) => a.name.localeCompare(b.name)));
  for (const entry of entries) {
    {
      const relPath = `packages/metrics/${entry.name}`;
      const text = readFileSync(join(metricsDir, entry.name), "utf8");
      const audit = auditCliFlagValidationSource(relPath, text);
      let usesReadArguments = audit.usesReadArguments;
      let validated = audit.validated;
      if (audit.readsProcessArgv && !(usesReadArguments)) {
        {
          const delegated = auditDelegatedSrcImports(metricsDir, relPath, text);
          if (delegated.usesReadArguments) {
            usesReadArguments = true;
          }
          if (delegated.validated) {
            validated = true;
          }
        }
      }
      if (usesReadArguments) {
        atoms.push(["metrics_cli_flag_validation", ["quote", relPath], validated]);
      }
      atoms.push(["metrics_cli_argv_audit", ["quote", relPath], audit.readsProcessArgv, usesReadArguments]);
    }
  }
  return atoms;
};

const formatMetricsCliFlagValidationHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "metrics-cli-unvalidated-flags") {
    return `call \`assertKnownFlags("<cli>", args, KNOWN_FLAGS)\` or \`args.unknownFlags(...)\` in ${violation.subject}`;
  }
  if (violation.kind === "metrics-cli-bypasses-read-arguments") {
    return `parse process.argv via \`readArguments(...)\` + \`assertKnownFlags(...)\` in ${violation.subject}`;
  }
  return undefined;
};

export const metricsCliFlagValidationExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectMetricsCliFlagValidationAtoms(repoRoot)), "formatHint": formatMetricsCliFlagValidationHint, "name": "metrics-cli-flag-validation" };
