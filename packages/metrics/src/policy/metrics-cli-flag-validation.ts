// Generated from specs/metrics/policy-metrics-cli-flag-validation.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every packages/metrics/*.ts CLI entrypoint using readArguments validates unknown flags via assertKnownFlags or unknownFlags.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSourceFile, forEachChild, isCallExpression, isIdentifier, isPropertyAccessExpression, type Node, ScriptKind, ScriptTarget } from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface CliFlagValidationAudit {
  readonly file: string;
  readonly usesReadArguments: boolean;
  readonly validated: boolean;
}

/** Audits a metrics CLI entrypoint source to check whether it calls readArguments and validates unknown flags via assertKnownFlags or unknownFlags. */
export const auditCliFlagValidationSource = (relPath: string, sourceText: string): CliFlagValidationAudit => {
  const sf = createSourceFile(relPath, sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  let usesReadArguments = false;
  let validated = false;
  const stack = [sf] as Node[];
  while (stack.length > 0) {
    {
      const node = stack.pop();
      if (node === undefined) {
        continue;
      }
      if (isCallExpression(node)) {
        {
          const expr = node.expression;
          const calleeName = isIdentifier(expr) ? expr.text : (isPropertyAccessExpression(expr) ? expr.name.text : "");
          if (calleeName === "readArguments") {
            usesReadArguments = true;
          }
          if ((calleeName === "assertKnownFlags") || (calleeName === "unknownFlags")) {
            validated = true;
          }
        }
      }
      forEachChild(node, ((child: Node) => {
  stack.push(child);
}));
    }
  }
  return { "file": relPath, usesReadArguments, validated };
};

export const collectMetricsCliFlagValidationAtoms = (repoRoot: string): readonly unknown[] => {
  const metricsDir = join(repoRoot, "packages/metrics");
  if (!(existsSync(metricsDir))) {
    return [];
  }
  const atoms = [] as unknown[];
  const entries = ((readdirSync(metricsDir, { "withFileTypes": true })).filter(((entry) => entry.isFile() && entry.name.endsWith(".ts") && !(entry.name.endsWith(".d.ts"))))).sort(((a, b) => a.name.localeCompare(b.name)));
  for (const entry of entries) {
    {
      const relPath = `packages/metrics/${entry.name}`;
      const text = readFileSync(join(metricsDir, entry.name), "utf8");
      const audit = auditCliFlagValidationSource(relPath, text);
      if (audit.usesReadArguments) {
        atoms.push(["metrics_cli_flag_validation", ["quote", audit.file], audit.validated]);
      }
    }
  }
  return atoms;
};

const formatMetricsCliFlagValidationHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "metrics-cli-unvalidated-flags" ? `call \`assertKnownFlags("<cli>", args, KNOWN_FLAGS)\` or \`args.unknownFlags(...)\` in ${violation.subject}` : undefined;

export const metricsCliFlagValidationExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectMetricsCliFlagValidationAtoms(repoRoot)), "formatHint": formatMetricsCliFlagValidationHint, "name": "metrics-cli-flag-validation" };
