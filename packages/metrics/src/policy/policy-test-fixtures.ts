// Generated from specs/metrics/policy-test-fixtures.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring policy tests in packages/metrics/src/tests/ reuse emptyFacts() from ./policy-test-helpers.ts instead of duplicating inline RepoFacts literals.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const INLINE_REPO_FACTS_FIELDS: readonly string[] = ["arityEntries:", "coreExports:", "coreModules:", "workspacePkgs:"];

export const hasDuplicateRepoFactsStub = (source: string): boolean => {
  const lines = source.split("\n");
  const windowSize = 20;
  for (let start = 0; start < lines.length; start += 1) {
    {
      const line = lines[start] ?? "";
      if (!(line.includes("arityEntries:"))) {
        continue;
      }
      const from = Math.max(0, (start - 4));
      const chunk = (lines.slice(from, (start + windowSize))).join("\n");
      if (INLINE_REPO_FACTS_FIELDS.every(((marker) => chunk.includes(marker)))) {
        return true;
      }
    }
  }
  return false;
};

export const collectPolicyTestFixturesAtoms = (repoRoot: string): readonly unknown[] => {
  const testsDir = join(repoRoot, "packages/metrics/src/tests");
  if (!(existsSync(testsDir))) {
    return [];
  }
  const atoms = [] as unknown[];
  const files = ((readdirSync(testsDir)).filter(((f) => f.endsWith(".test.ts")))).sort();
  for (const file of files) {
    {
      const rel = `packages/metrics/src/tests/${file}`;
      const src = readFileSync(join(testsDir, file), "utf8");
      const dup = hasDuplicateRepoFactsStub(src);
      atoms.push(["policy_test_repo_facts_stub", ["quote", rel], dup]);
    }
  }
  return atoms;
};

export const formatPolicyTestFixturesHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "policy-test-duplicate-repo-facts" ? `replace the inline RepoFacts literal in \`${violation.subject}\` with \`emptyFacts(...)\` imported from \`./policy-test-helpers.ts\`` : undefined;

export const policyTestFixturesExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectPolicyTestFixturesAtoms(repoRoot)), "formatHint": formatPolicyTestFixturesHint, "name": "policy-test-fixtures" };
