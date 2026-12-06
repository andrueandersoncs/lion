// Generated from specs/metrics/policy-policy-extension-exports.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular AST-based policy extension verifying that every collector module under `packages/metrics/src/policy/*.ts` (excluding `extensions.ts`, `types.ts`, and tests) exports at least one `PolicyExtensionSpec` so `discoverPolicyExtensions()` never silently skips a mistyped collector. This module itself is auto-discovered with zero edits to `extensions.ts`.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasExportModifier } from "../policy-ast-helpers.ts";
import { discoverPolicyExtensionFiles } from "../policy-extensions-loader.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";
import { createSourceFile, type ExportDeclaration, type Expression, isAsExpression, isExportDeclaration, isIdentifier, isMethodDeclaration, isNamedExports, isObjectLiteralExpression, isPropertyAssignment, isSatisfiesExpression, isShorthandPropertyAssignment, isStringLiteral, isTypeReferenceNode, isVariableStatement, ScriptTarget, type VariableDeclaration, type VariableStatement } from "typescript";

const POLICY_EXT_DIR = "packages/metrics/src/policy";

const objectLiteralHasExtensionShape = (expr: Expression): boolean => {
  const inner = isAsExpression(expr) || isSatisfiesExpression(expr) ? expr.expression : expr;
  if (!(isObjectLiteralExpression(inner))) {
    {
      return false;
    }
  }
  const propNames = new Set<string>();
  for (const prop of inner.properties) {
    {
      if (((isPropertyAssignment(prop) || isShorthandPropertyAssignment(prop)) || isMethodDeclaration(prop)) && (isIdentifier(prop.name) || isStringLiteral(prop.name))) {
        {
          propNames.add(prop.name.text);
        }
      }
    }
  }
  return propNames.has("name") && propNames.has("collectAtoms");
};

const declarationTypeIsExtensionSpec = (decl: VariableDeclaration): boolean =>
  (((decl.type !== undefined) && isTypeReferenceNode(decl.type)) && isIdentifier(decl.type.typeName)) && (decl.type.typeName.text === "PolicyExtensionSpec");

const isPolicySpecDeclaration = (decl: VariableDeclaration): boolean =>
  declarationTypeIsExtensionSpec(decl) || ((decl.initializer !== undefined) && objectLiteralHasExtensionShape(decl.initializer));

const scanVariableStatementForSpecs = (stmt: VariableStatement, localSpecs: Set<string>): boolean => {
  const isExp = hasExportModifier(stmt);
  for (const decl of stmt.declarationList.declarations) {
    {
      if (!(isPolicySpecDeclaration(decl))) {
        {
          continue;
        }
      }
      if (isExp) {
        {
          return true;
        }
      }
      if (isIdentifier(decl.name)) {
        {
          localSpecs.add(decl.name.text);
        }
      }
    }
  }
  return false;
};

const exportClauseIncludesLocalSpec = (stmt: ExportDeclaration, localSpecs: ReadonlySet<string>): boolean => {
  if ((stmt.exportClause === undefined) || !(isNamedExports(stmt.exportClause))) {
    {
      return false;
    }
  }
  return stmt.exportClause.elements.some(((spec) => localSpecs.has(((spec.propertyName ?? spec.name)).text)));
};

export const moduleExportsPolicyExtension = (source: string): boolean => {
  const sf = createSourceFile("policy-ext.ts", source, ScriptTarget.Latest, true);
  const localSpecs = new Set<string>();
  for (const stmt of sf.statements) {
    {
      if (isVariableStatement(stmt) && scanVariableStatementForSpecs(stmt, localSpecs)) {
        {
          return true;
        }
      }
      if (isExportDeclaration(stmt) && exportClauseIncludesLocalSpec(stmt, localSpecs)) {
        {
          return true;
        }
      }
    }
  }
  return false;
};

export const collectPolicyExtensionExportAtoms = (repoRoot: string): readonly unknown[] => {
  const dir = join(repoRoot, POLICY_EXT_DIR);
  const files = discoverPolicyExtensionFiles(dir);
  return files.map(((file) => {
  const rel = `${POLICY_EXT_DIR}/${file}`;
  const source = readFileSync(join(dir, file), "utf8");
  return ["policy_extension_ast_export", ["quote", rel], moduleExportsPolicyExtension(source)];
}));
};

export const policyExtensionExportsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => collectPolicyExtensionExportAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "policy-extension-missing-export" ? `export a \`PolicyExtensionSpec\` object (\`{ collectAtoms, name }\`) from ${violation.subject} so \`discoverPolicyExtensions()\` auto-loads it (or remove the unused module)` : undefined), "name": "policy-extension-exports" };
