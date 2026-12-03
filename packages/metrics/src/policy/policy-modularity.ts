/**
 * Modular policy extension enforcing policy architecture modularity:
 * 1. `policy-monolith-ratchet`: prevents monolithic `packages/metrics/src/policy.ts`
 *    and `policy/repo-invariants.json` from growing past their ratcheted line ceilings.
 * 2. `orphan-policy-extension`: ensures every plugin file under
 *    `packages/metrics/src/policy/*.ts` exports a valid `PolicyExtensionSpec`
 *    so auto-discovery never silently drops a broken module.
 * 3. `malformed-policy-invariant-file`: ensures every `policy/invariants/*.json`
 *    file parses cleanly as a Lion `["begin", ...]` program.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import type { PolicyExtensionSpec } from "./types.ts";

export const POLICY_MONOLITH_FILES = [
  "packages/metrics/src/policy.ts",
  "policy/repo-invariants.json",
] as const;

const EXCLUDED_EXTENSION_FILES = new Set(["extensions.ts", "types.ts"]);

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
  if (existsSync(extDir)) {
    const files = readdirSync(extDir)
      .filter(
        (file) =>
          file.endsWith(".ts") &&
          !file.endsWith(".test.ts") &&
          !file.endsWith(".d.ts") &&
          !EXCLUDED_EXTENSION_FILES.has(file)
      )
      .sort();
    for (const file of files) {
      const rel = `packages/metrics/src/policy/${file}`;
      const valid = hasExportedPolicyExtensionSpec(
        readFileSync(join(extDir, file), "utf8")
      );
      atoms.push(["policy_extension_module", q(rel), valid]);
    }
  }

  const invDir = join(repoRoot, "policy/invariants");
  if (existsSync(invDir)) {
    const files = readdirSync(invDir)
      .filter((file) => file.endsWith(".json"))
      .sort();
    for (const file of files) {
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
  name: "policy-modularity",
};
