/**
 * Unified modular policy extension enforcing policy architecture modularity in
 * one single pass:
 * 1. `policy-monolith-ratchet`: prevents monolithic `packages/metrics/src/policy.ts`
 *    and `policy/repo-invariants.json` from growing past their ratcheted line ceilings.
 * 2. `orphan-policy-extension`: ensures every plugin file under
 *    `packages/metrics/src/policy/*.ts` exports a valid `PolicyExtensionSpec`
 *    so auto-discovery never silently drops a broken module.
 * 3. `malformed-policy-invariant-file`: ensures every `policy/invariants/*.json`
 *    file parses cleanly as a Lion `["begin", ...]` program.
 * 4. `policy-extension-missing-test` & `policy-extension-unregistered`: ensures
 *    every collector under `packages/metrics/src/policy/<slug>.ts` is
 *    registered (via auto-discovery or static import in `extensions.ts`) and
 *    covered by a dedicated modular test suite outside monolithic `policy.test.ts`.
 * 5. `legacy-policy-monolith-growth`: enforces frozen ceilings on rule count in
 *    `policy/repo-invariants.json` and line count in `packages/metrics/src/tests/policy.test.ts`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import ts from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export const POLICY_MONOLITH_FILES = [
  "packages/metrics/src/policy.ts",
  "policy/repo-invariants.json",
] as const;

/** Frozen ceiling on `policy_violation` rule heads in monolithic `policy/repo-invariants.json`. */
export const LEGACY_POLICY_RULES_CEILING = 54;

/** Frozen ceiling on line count in `packages/metrics/src/tests/policy.test.ts`. */
export const POLICY_TEST_LINE_CEILING = 750;

const EXCLUDED_EXTENSION_FILES = new Set(["extensions.ts", "types.ts"]);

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

/** Counts newline-delimited lines in `text` (0 for empty string). */
export const countLines = (text: string): number =>
  text.length === 0 ? 0 : text.split("\n").length;

const hasExportModifier = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ??
    false);

const isSpecObjectLiteral = (expr: ts.Expression): boolean => {
  if (!ts.isObjectLiteralExpression(expr)) {
    return false;
  }
  const propNames = new Set<string>();
  for (const prop of expr.properties) {
    if (
      (ts.isPropertyAssignment(prop) ||
        ts.isShorthandPropertyAssignment(prop) ||
        ts.isMethodDeclaration(prop)) &&
      prop.name !== undefined &&
      (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
    ) {
      propNames.add(prop.name.text);
    }
  }
  return propNames.has("name") && propNames.has("collectAtoms");
};

/**
 * Statically checks via TypeScript AST whether a policy extension `.ts` source
 * exports at least one `PolicyExtensionSpec`-shaped value (`PolicyExtensionSpec`
 * type annotation or an exported object literal with `name` + `collectAtoms`).
 */
export const hasExportedPolicyExtensionSpec = (sourceText: string): boolean => {
  const sf = ts.createSourceFile(
    "extension.ts",
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  for (const stmt of sf.statements) {
    if (!hasExportModifier(stmt)) {
      continue;
    }
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (decl.type?.getText(sf).includes("PolicyExtensionSpec")) {
          return true;
        }
        if (
          decl.initializer !== undefined &&
          isSpecObjectLiteral(decl.initializer)
        ) {
          return true;
        }
      }
    }
  }
  return false;
};

/** Returns `true` iff `text` parses as a valid Lion `["begin", ...]` JSON array. */
export const isValidLionBeginProgram = (text: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) && parsed.length >= 1 && parsed[0] === "begin";
  } catch {
    return false;
  }
};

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

const listPolicyPluginFiles = (policyDir: string): readonly string[] => {
  if (!existsSync(policyDir)) {
    return [];
  }
  return readdirSync(policyDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts") &&
        !entry.name.endsWith(".d.ts") &&
        !EXCLUDED_EXTENSION_FILES.has(entry.name)
    )
    .map((entry) => entry.name)
    .sort();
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
  const files = listPolicyPluginFiles(policyDir);
  if (files.length === 0) {
    return [];
  }
  const extensionsFile = join(policyDir, "extensions.ts");
  const autoDiscovers = extensionsRegistryUsesAutoDiscovery(extensionsFile);
  const registeredSlugs = importedSlugsFromExtensionsRegistry(extensionsFile);
  const testedSlugs = testedPolicySlugsFromDedicatedTests(
    join(repoRoot, "packages/metrics/src/tests")
  );
  return files
    .map((file) => {
      const slug = file.slice(0, -3);
      const registered = autoDiscovers
        ? hasExportedPolicyExtensionSpec(
            readFileSync(join(policyDir, file), "utf8")
          )
        : registeredSlugs.has(slug);
      return {
        hasDedicatedTest: testedSlugs.has(slug),
        registered,
        slug,
      };
    })
    .sort((a, b) => a.slug.localeCompare(b.slug));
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
      actual: countLines(readFileSync(policyTestAbs, "utf8")),
      ceiling: POLICY_TEST_LINE_CEILING,
      metric: "lines",
      path: policyTestRel,
    });
  }
  return metrics;
};

const recordImportClauseBindings = (
  clause: ts.ImportClause,
  targetFile: string,
  bindings: Map<string, string>
): void => {
  if (clause.name !== undefined) {
    bindings.set(clause.name.text, targetFile);
  }
  const named = clause.namedBindings;
  if (named === undefined || !ts.isNamedImports(named)) {
    return;
  }
  for (const el of named.elements) {
    if (!el.isTypeOnly) {
      bindings.set(el.name.text, targetFile);
    }
  }
};

const unwrapExpr = (expr: ts.Expression): ts.Expression => {
  let cur = expr;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
};

const findExtensionsArrayExpr = (
  sf: ts.SourceFile
): ts.ArrayLiteralExpression | undefined => {
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) {
      continue;
    }
    for (const decl of stmt.declarationList.declarations) {
      if (
        ts.isIdentifier(decl.name) &&
        decl.name.text === "POLICY_EXTENSIONS" &&
        decl.initializer !== undefined
      ) {
        const init = unwrapExpr(decl.initializer);
        if (ts.isArrayLiteralExpression(init)) {
          return init;
        }
      }
    }
  }
  return undefined;
};

/** Parses a static `extensions.ts` source via AST and returns registered `./<file>.ts` basenames. */
export const findRegisteredExtensionModules = (
  extensionsSource: string
): ReadonlySet<string> => {
  const sf = ts.createSourceFile(
    "extensions.ts",
    extensionsSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const bindings = new Map<string, string>();
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      stmt.importClause !== undefined &&
      !stmt.importClause.isTypeOnly &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.moduleSpecifier.text.startsWith("./")
    ) {
      recordImportClauseBindings(
        stmt.importClause,
        basename(stmt.moduleSpecifier.text),
        bindings
      );
    }
  }
  const registered = new Set<string>();
  const arrayExpr = findExtensionsArrayExpr(sf);
  if (arrayExpr === undefined) {
    return registered;
  }
  for (const el of arrayExpr.elements) {
    const inner = unwrapExpr(el);
    if (ts.isIdentifier(inner)) {
      const target = bindings.get(inner.text);
      if (target !== undefined) {
        registered.add(target);
      }
    }
  }
  return registered;
};

/** Lists all policy extension collector filenames under `packages/metrics/src/policy/`. */
export const listPolicyExtensionFiles = (repoRoot: string): readonly string[] =>
  listPolicyPluginFiles(join(repoRoot, "packages/metrics/src/policy"));

/** Counts declared `["rule", ["policy_violation", ...], ...]` forms in a parsed Lion program. */
export const countPolicyViolationRules = (program: unknown): number => {
  if (!Array.isArray(program)) {
    return 0;
  }
  let count = 0;
  for (const form of program) {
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
};

const q = (value: string): readonly ["quote", string] => ["quote", value];

export const collectPolicyModularityAtoms = (repoRoot: string): unknown[] => {
  const atoms: unknown[] = [];

  for (const rel of POLICY_MONOLITH_FILES) {
    const full = join(repoRoot, rel);
    if (existsSync(full)) {
      atoms.push([
        "policy_monolith_lines",
        q(rel),
        countLines(readFileSync(full, "utf8")),
      ]);
    }
  }

  const extDir = join(repoRoot, "packages/metrics/src/policy");
  const files = listPolicyPluginFiles(extDir);
  if (files.length > 0) {
    const extensionsFile = join(extDir, "extensions.ts");
    const autoDiscovers = extensionsRegistryUsesAutoDiscovery(extensionsFile);
    const registeredSlugs = importedSlugsFromExtensionsRegistry(extensionsFile);
    const testedSlugs = testedPolicySlugsFromDedicatedTests(
      join(repoRoot, "packages/metrics/src/tests")
    );
    for (const file of files) {
      const rel = `packages/metrics/src/policy/${file}`;
      const slug = file.slice(0, -3);
      const validSpec = hasExportedPolicyExtensionSpec(
        readFileSync(join(extDir, file), "utf8")
      );
      atoms.push(["policy_extension_module", q(rel), validSpec]);
      atoms.push([
        "policy_extension_registration",
        q(rel),
        autoDiscovers ? validSpec : registeredSlugs.has(slug),
      ]);
      atoms.push([
        "policy_extension_status",
        q(slug),
        autoDiscovers ? validSpec : registeredSlugs.has(slug),
        testedSlugs.has(slug),
      ]);
    }
  }

  for (const item of collectLegacyPolicyMonolithMetrics(repoRoot)) {
    atoms.push([
      "legacy_policy_monolith",
      q(item.path),
      q(item.metric),
      item.actual,
      item.ceiling,
    ]);
    if (
      item.path === "policy/repo-invariants.json" &&
      item.metric === "policy_violation_rules"
    ) {
      atoms.push(["monolithic_policy_rule_count", item.actual]);
    }
  }

  const invDir = join(repoRoot, "policy/invariants");
  if (existsSync(invDir)) {
    const invFiles = readdirSync(invDir)
      .filter((file) => file.endsWith(".json"))
      .sort();
    for (const file of invFiles) {
      const rel = `policy/invariants/${file}`;
      const valid = isValidLionBeginProgram(
        readFileSync(join(invDir, file), "utf8")
      );
      atoms.push(["policy_invariant_file", q(rel), valid]);
    }
  }

  return atoms;
};

export const policyModularityExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectPolicyModularityAtoms(repoRoot),
  formatHint: (violation: PolicyViolationHintInput): string | undefined => {
    if (violation.kind === "policy-extension-missing-test") {
      return `create dedicated modular test suite packages/metrics/src/tests/policy-${violation.subject}.test.ts instead of appending to monolithic policy.test.ts (${violation.detail})`;
    }
    if (violation.kind === "policy-extension-unregistered") {
      return `export a valid PolicyExtensionSpec from packages/metrics/src/policy/${violation.subject}.ts or register it in packages/metrics/src/policy/extensions.ts (${violation.detail})`;
    }
    if (violation.kind === "legacy-policy-monolith-growth") {
      return `add new invariants in policy/invariants/<topic>.json + packages/metrics/src/policy/<topic>.ts + packages/metrics/src/tests/policy-<topic>.test.ts instead of growing ${violation.subject} (${violation.detail})`;
    }
    return undefined;
  },
  name: "policy-modularity",
};
