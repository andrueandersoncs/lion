// Generated from specs/metrics/policy-policy-extension-exports.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular AST-based policy extension verifying that every collector module under `packages/metrics/src/policy/*.ts` exports a `PolicyExtensionSpec`, delegating AST inspection to `./policy-modularity.ts`.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { join } from "node:path";
import { discoverPolicyExtensionFiles } from "../policy-extensions-loader.ts";
import { getDefaultRepoScanContext } from "../repo-scan-context.ts";
import { hasExportedPolicyExtensionSpec } from "./policy-modularity.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const POLICY_EXT_DIR = "packages/metrics/src/policy";

/** Delegates PolicyExtensionSpec export detection to hasExportedPolicyExtensionSpec in policy-modularity.ts. */
export const moduleExportsPolicyExtension = hasExportedPolicyExtensionSpec;

export const collectPolicyExtensionExportAtoms = (repoRoot: string): readonly unknown[] => {
  const dir = join(repoRoot, POLICY_EXT_DIR);
  const files = discoverPolicyExtensionFiles(dir);
  const ctx = getDefaultRepoScanContext(repoRoot);
  return files.map(((file) => {
  const rel = `${POLICY_EXT_DIR}/${file}`;
  const source = ctx.readText(rel);
  return ["policy_extension_ast_export", ["quote", rel], hasExportedPolicyExtensionSpec(source)];
}));
};

export const policyExtensionExportsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => collectPolicyExtensionExportAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "policy-extension-missing-export" ? `export a \`PolicyExtensionSpec\` object (\`{ collectAtoms, name }\`) from ${violation.subject} so \`discoverPolicyExtensions()\` auto-loads it (or remove the unused module)` : undefined), "name": "policy-extension-exports" };
