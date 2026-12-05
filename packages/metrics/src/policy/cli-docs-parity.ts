// Generated from specs/metrics/policy-cli-docs-parity.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension verifying that every CLI subcommand registered in packages/cli/src/index.ts CLI_SUBCOMMAND_REGISTRY is documented in docs-model/pages/reference/cli.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSourceFile, type Expression, forEachChild, isArrayLiteralExpression, isAsExpression, isIdentifier, isObjectLiteralExpression, isParenthesizedExpression, isPropertyAssignment, isStringLiteral, isVariableDeclaration, type Node, ScriptKind, ScriptTarget } from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface CliSubcommandParity {
  readonly documented: boolean;
  readonly name: string;
}

/** Extracts sorted subcommand names declared in CLI_SUBCOMMAND_REGISTRY from packages/cli/src/index.ts using the TypeScript compiler AST. */
export const extractRegisteredCliSubcommands = (sourceText: string): readonly string[] => {
  const sf = createSourceFile("packages/cli/src/index.ts", sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  const names = new Set<string>();
  const stack = [sf] as Node[];
  while ((stack).length > 0) {
    {
      const node = (stack).pop();
      if ((node) === undefined) {
        continue;
      }
      if (isVariableDeclaration(node) && isIdentifier(node.name) && (node.name.text === "CLI_SUBCOMMAND_REGISTRY") && !(((node.initializer) === undefined))) {
        {
          let init = node.initializer as Expression;
          while (isAsExpression(init) || isParenthesizedExpression(init)) {
            init = init.expression;
          }
          if (isArrayLiteralExpression(init)) {
            for (const el of init.elements) {
              if (isObjectLiteralExpression(el)) {
                for (const prop of el.properties) {
                  if (isPropertyAssignment(prop) && (isIdentifier(prop.name) || isStringLiteral(prop.name)) && (prop.name.text === "name") && isStringLiteral(prop.initializer)) {
                    (names).add(prop.initializer.text);
                  }
                }
              }
            }
          }
        }
      }
      forEachChild(node, ((child: Node) => {
  (stack).push(child);
  return;
}));
    }
  }
  return (Array.from(names)).sort();
};

/** Checks each registered CLI subcommand against docs-model/pages/reference/cli.json for an explicit `lion <subcommand>` entry. */
export const auditCliDocsParity = (cliIndexSource: string, cliDocsSource: string): readonly CliSubcommandParity[] => {
  const subcommands = extractRegisteredCliSubcommands(cliIndexSource);
  return subcommands.map(((name) => ({ "documented": cliDocsSource.includes(`lion ${name}`), name })));
};

export const collectCliDocsParityAtoms = (repoRoot: string): readonly unknown[] => {
  const cliPath = join(repoRoot, "packages/cli/src/index.ts");
  const docsPath = join(repoRoot, "docs-model/pages/reference/cli.json");
  if (!(existsSync(cliPath)) || !(existsSync(docsPath))) {
    return [];
  }
  const audits = auditCliDocsParity(readFileSync(cliPath, "utf8"), readFileSync(docsPath, "utf8"));
  return audits.map(((a) => ["cli_subcommand_doc", ["quote", a.name], a.documented]));
};

const formatCliDocsParityHint = (violation: PolicyViolationHintInput): string | undefined => {
  return violation.kind === "cli-subcommand-undocumented" ? `document \`lion ${violation.subject}\` in docs-model/pages/reference/cli.json and run \`bun run docs\` (${violation.detail})` : undefined;
};

export const cliDocsParityExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectCliDocsParityAtoms(repoRoot)), "formatHint": formatCliDocsParityHint, "name": "cli-docs-parity" };
