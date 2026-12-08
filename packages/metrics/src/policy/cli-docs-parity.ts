// Generated from specs/metrics/policy-cli-docs-parity.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension verifying that every CLI subcommand registered in packages/cli/src/index.ts CLI_SUBCOMMAND_REGISTRY is documented in docs-model/pages/reference/cli.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extractRegisteredCliSubcommands } from "../command-surface.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export { extractRegisteredCliSubcommands } from "../command-surface.ts";

export interface CliSubcommandParity {
  readonly documented: boolean;
  readonly name: string;
}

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
