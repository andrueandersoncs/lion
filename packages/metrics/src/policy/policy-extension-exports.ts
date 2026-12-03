/**
 * Modular AST-based policy extension verifying that every collector module
 * under `packages/metrics/src/policy/*.ts` (excluding `extensions.ts`,
 * `types.ts`, and tests) exports at least one `PolicyExtensionSpec` so
 * `discoverPolicyExtensions()` never silently skips a mistyped collector.
 *
 * This module itself is auto-discovered with zero edits to `extensions.ts`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const POLICY_EXT_DIR = "packages/metrics/src/policy";
const IGNORED_FILES = new Set(["extensions.ts", "types.ts"]);

const hasExportModifier = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ??
    false);

const objectLiteralHasExtensionShape = (expr: ts.Expression): boolean => {
  const inner =
    ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)
      ? expr.expression
      : expr;
  if (!ts.isObjectLiteralExpression(inner)) {
    return false;
  }
  const propNames = new Set<string>();
  for (const prop of inner.properties) {
    if (
      (ts.isPropertyAssignment(prop) ||
        ts.isShorthandPropertyAssignment(prop) ||
        ts.isMethodDeclaration(prop)) &&
      (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
    ) {
      propNames.add(prop.name.text);
    }
  }
  return propNames.has("name") && propNames.has("collectAtoms");
};

const declarationTypeIsExtensionSpec = (
  decl: ts.VariableDeclaration
): boolean =>
  decl.type !== undefined &&
  ts.isTypeReferenceNode(decl.type) &&
  ts.isIdentifier(decl.type.typeName) &&
  decl.type.typeName.text === "PolicyExtensionSpec";

const isPolicySpecDeclaration = (decl: ts.VariableDeclaration): boolean =>
  declarationTypeIsExtensionSpec(decl) ||
  (decl.initializer !== undefined &&
    objectLiteralHasExtensionShape(decl.initializer));

const scanVariableStatementForSpecs = (
  stmt: ts.VariableStatement,
  localSpecs: Set<string>
): boolean => {
  const isExp = hasExportModifier(stmt);
  for (const decl of stmt.declarationList.declarations) {
    if (!isPolicySpecDeclaration(decl)) {
      continue;
    }
    if (isExp) {
      return true;
    }
    if (ts.isIdentifier(decl.name)) {
      localSpecs.add(decl.name.text);
    }
  }
  return false;
};

const exportClauseIncludesLocalSpec = (
  stmt: ts.ExportDeclaration,
  localSpecs: ReadonlySet<string>
): boolean => {
  if (
    stmt.exportClause === undefined ||
    !ts.isNamedExports(stmt.exportClause)
  ) {
    return false;
  }
  return stmt.exportClause.elements.some((spec) =>
    localSpecs.has((spec.propertyName ?? spec.name).text)
  );
};

/**
 * Uses the TypeScript AST (`ts.createSourceFile`) to determine whether `source`
 * exports at least one `PolicyExtensionSpec` (typed or structurally `{ name, collectAtoms }`).
 */
export const moduleExportsPolicyExtension = (source: string): boolean => {
  const sf = ts.createSourceFile(
    "policy-ext.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const localSpecs = new Set<string>();
  for (const stmt of sf.statements) {
    if (
      ts.isVariableStatement(stmt) &&
      scanVariableStatementForSpecs(stmt, localSpecs)
    ) {
      return true;
    }
    if (
      ts.isExportDeclaration(stmt) &&
      exportClauseIncludesLocalSpec(stmt, localSpecs)
    ) {
      return true;
    }
  }
  return false;
};

/** Collects `policy_extension_ast_export(path, exports_spec)` atoms for `repoRoot`. */
export const collectPolicyExtensionExportAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const dir = join(repoRoot, POLICY_EXT_DIR);
  if (!existsSync(dir)) {
    return [];
  }
  const files = readdirSync(dir)
    .filter(
      (file) =>
        file.endsWith(".ts") &&
        !file.endsWith(".test.ts") &&
        !file.endsWith(".d.ts") &&
        !IGNORED_FILES.has(file)
    )
    .sort();
  return files.map((file) => {
    const rel = `${POLICY_EXT_DIR}/${file}`;
    const source = readFileSync(join(dir, file), "utf8");
    return [
      "policy_extension_ast_export",
      ["quote", rel],
      moduleExportsPolicyExtension(source),
    ];
  });
};

export const policyExtensionExportsExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectPolicyExtensionExportAtoms(repoRoot),
  formatHint: (violation: PolicyViolationHintInput): string | undefined =>
    violation.kind === "policy-extension-missing-export"
      ? `export a \`PolicyExtensionSpec\` object (\`{ collectAtoms, name }\`) from ${violation.subject} so \`discoverPolicyExtensions()\` auto-loads it (or remove the unused module)`
      : undefined,
  name: "policy-extension-exports",
};
