/**
 * Modular policy extension enforcing that:
 * 1. Every policy collector under `packages/metrics/src/policy/<slug>.ts` is
 *    statically registered in `packages/metrics/src/policy/extensions.ts` and
 *    ships with a dedicated `packages/metrics/src/tests/policy-<slug>.test.ts`.
 * 2. Frozen monolithic policy files (`policy/repo-invariants.json` violation
 *    rule count and `packages/metrics/src/tests/policy.test.ts` line count) do
 *    not silently regrow into merge-conflict hotspots.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { hasExportedPolicyExtensionSpec } from "./policy-modularity.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

/** Frozen ceiling on `policy_violation` rule heads in monolithic `policy/repo-invariants.json`. */
export const LEGACY_POLICY_RULES_CEILING = 54;

/** Frozen ceiling on line count in `packages/metrics/src/tests/policy.test.ts`. */
export const POLICY_TEST_LINE_CEILING = 750;

const RESERVED_POLICY_FILES = new Set(["extensions.ts", "types.ts"]);

export interface PolicyExtensionStatus {
  readonly hasDedicatedTest: boolean;
  readonly registered: boolean;
  readonly slug: string;
}

export interface LegacyPolicyMonolithMetric {
  readonly actual: number;
  readonly ceiling: number;
  readonly metric: string;
  readonly path: string;
}

const importedSlugsFromExtensionsRegistry = (
  extensionsFile: string
): ReadonlySet<string> => {
  const slugs = new Set<string>();
  if (!existsSync(extensionsFile)) {
    return slugs;
  }
  const source = readFileSync(extensionsFile, "utf8");
  const sf = ts.createSourceFile(
    extensionsFile,
    source,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS
  );
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      const spec = stmt.moduleSpecifier.text;
      if (spec.startsWith("./")) {
        const bare = spec.endsWith(".ts") ? spec.slice(2, -3) : spec.slice(2);
        slugs.add(bare);
      }
    }
  }
  return slugs;
};

const collectPolicyImportsFromTestFile = (
  fullPath: string,
  slugs: Set<string>
): void => {
  const sf = ts.createSourceFile(
    fullPath,
    readFileSync(fullPath, "utf8"),
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS
  );
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      const spec = stmt.moduleSpecifier.text;
      if (spec.startsWith("../policy/")) {
        const rest = spec.slice("../policy/".length);
        slugs.add(rest.endsWith(".ts") ? rest.slice(0, -3) : rest);
      }
    }
  }
};

const testedPolicySlugsFromDedicatedTests = (
  testsDir: string
): ReadonlySet<string> => {
  const slugs = new Set<string>();
  if (!existsSync(testsDir)) {
    return slugs;
  }
  for (const entry of readdirSync(testsDir, { withFileTypes: true })) {
    if (
      !(entry.isFile() && entry.name.endsWith(".test.ts")) ||
      entry.name === "policy.test.ts"
    ) {
      continue;
    }
    if (entry.name.startsWith("policy-")) {
      slugs.add(entry.name.slice("policy-".length, -".test.ts".length));
    }
    collectPolicyImportsFromTestFile(join(testsDir, entry.name), slugs);
  }
  return slugs;
};

const extensionsRegistryUsesAutoDiscovery = (
  extensionsFile: string
): boolean => {
  if (!existsSync(extensionsFile)) {
    return false;
  }
  const source = readFileSync(extensionsFile, "utf8");
  return (
    source.includes("discoverPolicyExtensionFiles") &&
    source.includes("loadPolicyExtensionsFromDir")
  );
};

/**
 * Inspects every collector under `packages/metrics/src/policy/<slug>.ts`
 * (excluding `types.ts` and `extensions.ts`) to verify registration in
 * `extensions.ts` (via static import or directory auto-discovery) and coverage
 * by a dedicated modular test suite outside monolithic `policy.test.ts`.
 */
export const collectPolicyExtensionStatuses = (
  repoRoot: string
): readonly PolicyExtensionStatus[] => {
  const policyDir = join(repoRoot, "packages/metrics/src/policy");
  if (!existsSync(policyDir)) {
    return [];
  }
  const extensionsFile = join(policyDir, "extensions.ts");
  const autoDiscovers = extensionsRegistryUsesAutoDiscovery(extensionsFile);
  const registeredSlugs = importedSlugsFromExtensionsRegistry(extensionsFile);
  const testedSlugs = testedPolicySlugsFromDedicatedTests(
    join(repoRoot, "packages/metrics/src/tests")
  );
  const statuses: PolicyExtensionStatus[] = [];
  for (const entry of readdirSync(policyDir, { withFileTypes: true })) {
    if (
      !(entry.isFile() && entry.name.endsWith(".ts")) ||
      entry.name.endsWith(".test.ts") ||
      RESERVED_POLICY_FILES.has(entry.name)
    ) {
      continue;
    }
    const slug = entry.name.slice(0, -3);
    const registered = autoDiscovers
      ? hasExportedPolicyExtensionSpec(
          readFileSync(join(policyDir, entry.name), "utf8")
        )
      : registeredSlugs.has(slug);
    statuses.push({
      hasDedicatedTest: testedSlugs.has(slug),
      registered,
      slug,
    });
  }
  return statuses.sort((a, b) => a.slug.localeCompare(b.slug));
};

const countLegacyPolicyViolationRules = (invariantsFile: string): number => {
  if (!existsSync(invariantsFile)) {
    return 0;
  }
  try {
    const parsed = JSON.parse(readFileSync(invariantsFile, "utf8")) as unknown;
    if (!Array.isArray(parsed)) {
      return 0;
    }
    let count = 0;
    for (const form of parsed) {
      if (
        Array.isArray(form) &&
        form[0] === "rule" &&
        Array.isArray(form[1]) &&
        form[1][0] === "policy_violation"
      ) {
        count += 1;
      }
    }
    return count;
  } catch {
    return 0;
  }
};

const countLines = (filePath: string): number => {
  if (!existsSync(filePath)) {
    return 0;
  }
  const text = readFileSync(filePath, "utf8");
  if (text.length === 0) {
    return 0;
  }
  return text.split("\n").length;
};

/**
 * Measures size metrics of frozen legacy policy monolith files against their
 * ceilings so new invariants and tests are added modularly instead of piling
 * onto shared merge-conflict hotspots.
 */
export const collectLegacyPolicyMonolithMetrics = (
  repoRoot: string
): readonly LegacyPolicyMonolithMetric[] => {
  const metrics: LegacyPolicyMonolithMetric[] = [];
  const invariantsRel = "policy/repo-invariants.json";
  const invariantsAbs = join(repoRoot, invariantsRel);
  if (existsSync(invariantsAbs)) {
    metrics.push({
      actual: countLegacyPolicyViolationRules(invariantsAbs),
      ceiling: LEGACY_POLICY_RULES_CEILING,
      metric: "policy_violation_rules",
      path: invariantsRel,
    });
  }
  const policyTestRel = "packages/metrics/src/tests/policy.test.ts";
  const policyTestAbs = join(repoRoot, policyTestRel);
  if (existsSync(policyTestAbs)) {
    metrics.push({
      actual: countLines(policyTestAbs),
      ceiling: POLICY_TEST_LINE_CEILING,
      metric: "lines",
      path: policyTestRel,
    });
  }
  return metrics;
};

export const toolingModularityGuardsExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] => [
    ...collectPolicyExtensionStatuses(repoRoot).map((status) => [
      "policy_extension_status",
      ["quote", status.slug],
      status.registered,
      status.hasDedicatedTest,
    ]),
    ...collectLegacyPolicyMonolithMetrics(repoRoot).map((item) => [
      "legacy_policy_monolith",
      ["quote", item.path],
      ["quote", item.metric],
      item.actual,
      item.ceiling,
    ]),
  ],
  formatHint: (violation: PolicyViolationHintInput): string | undefined => {
    if (violation.kind === "policy-extension-missing-test") {
      return `create dedicated modular test suite packages/metrics/src/tests/policy-${violation.subject}.test.ts instead of appending to monolithic policy.test.ts (${violation.detail})`;
    }
    if (violation.kind === "policy-extension-unregistered") {
      return `import and register packages/metrics/src/policy/${violation.subject}.ts in packages/metrics/src/policy/extensions.ts (${violation.detail})`;
    }
    if (violation.kind === "legacy-policy-monolith-growth") {
      return `add new invariants in policy/invariants/<topic>.json + packages/metrics/src/policy/<topic>.ts + packages/metrics/src/tests/policy-<topic>.test.ts instead of growing ${violation.subject} (${violation.detail})`;
    }
    return undefined;
  },
  name: "tooling-modularity-guards",
};
