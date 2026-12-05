// Generated from specs/metrics/policy-vitest-shared-config.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular AST-backed policy extension verifying that every workspace package's `vitest.config.ts` imports and applies `sharedVitestTestConfig()` from `vitest.shared.ts` without hardcoded `testTimeout` or `fsModuleCachePath` overrides (preserving per-package `.vitest-cache` isolation and host-load timeout scaling across all workspaces).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput, WorkspacePackageLike } from "./types.ts";
import { createSourceFile, type Expression, forEachChild, isCallExpression, isIdentifier, isImportDeclaration, isNamedImports, isPropertyAssignment, isSpreadAssignment, isStringLiteral, type NamedImportBindings, type Node, type PropertyName, ScriptKind, ScriptTarget, type SourceFile } from "typescript";

const FORBIDDEN_OVERRIDES = new Set(["fsModuleCachePath", "testTimeout"]);

const propertyKeyName = (name: PropertyName): string | undefined => {
  if (isIdentifier(name) || isStringLiteral(name)) {
    {
      return name.text;
    }
  }
  return undefined;
};

const recordSharedConfigAliases = (named: NamedImportBindings | undefined, aliases: Set<string>): void => {
  if ((named === undefined) || !(isNamedImports(named))) {
    {
      return;
    }
  }
  for (const el of named.elements) {
    {
      if (el.isTypeOnly) {
        {
          continue;
        }
      }
      const imported = el.propertyName?.text ?? el.name.text;
      if (imported === "sharedVitestTestConfig") {
        {
          aliases.add(el.name.text);
        }
      }
    }
  }
};

const collectSharedConfigImportAliases = (sf: SourceFile): ReadonlySet<string> => {
  const aliases = new Set<string>();
  for (const stmt of sf.statements) {
    {
      if (((!(isImportDeclaration(stmt)) || (stmt.importClause === undefined)) || stmt.importClause.isTypeOnly) || !(isStringLiteral(stmt.moduleSpecifier))) {
        {
          continue;
        }
      }
      if (stmt.moduleSpecifier.text.includes("vitest.shared")) {
        {
          recordSharedConfigAliases(stmt.importClause.namedBindings, aliases);
        }
      }
    }
  }
  return aliases;
};

const isCallToAny = (expr: Expression, names: ReadonlySet<string>): boolean => {
  if (!(isCallExpression(expr))) {
    {
      return false;
    }
  }
  return isIdentifier(expr.expression) && names.has(expr.expression.text);
};

export const analyzeVitestConfigSource = (sourceText: string, fileName = "vitest.config.ts"): readonly string[] => {
  const sf = createSourceFile(fileName, sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  const aliases = collectSharedConfigImportAliases(sf);
  const issues = [] as string[];
  if (aliases.size === 0) {
    {
      issues.push("missing import of sharedVitestTestConfig from vitest.shared.ts");
    }
  }
  let appliesSharedConfig = false;
  const overrides = new Set<string>();
  const visit = (node: Node) => {
  if (isSpreadAssignment(node) && isCallToAny(node.expression, aliases)) {
    {
      appliesSharedConfig = true;
    }
  }
  if (isPropertyAssignment(node)) {
    {
      const key = propertyKeyName(node.name);
      if ((key === "test") && isCallToAny(node.initializer, aliases)) {
        {
          appliesSharedConfig = true;
        }
      }
      if ((key !== undefined) && FORBIDDEN_OVERRIDES.has(key)) {
        {
          overrides.add(key);
        }
      }
    }
  }
  forEachChild(node, visit);
};
  visit(sf);
  if ((aliases.size > 0) && !(appliesSharedConfig)) {
    {
      issues.push("sharedVitestTestConfig is imported but not applied via ...sharedVitestTestConfig() or test: sharedVitestTestConfig()");
    }
  }
  for (const key of ([...(overrides)]).sort()) {
    {
      issues.push(`hardcoded ${key} overrides sharedVitestTestConfig()`);
    }
  }
  return issues;
};

export const vitestSharedConfigExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string, workspacePkgs: readonly WorkspacePackageLike[]) => {
  const atoms = [] as unknown[];
  for (const pkg of workspacePkgs) {
    {
      const configPath = join(repoRoot, pkg.dir, "vitest.config.ts");
      if (!(existsSync(configPath))) {
        {
          continue;
        }
      }
      const rel = `${pkg.dir}/vitest.config.ts`;
      const issues = analyzeVitestConfigSource(readFileSync(configPath, "utf8"), rel);
      for (const issue of issues) {
        {
          atoms.push(["vitest_shared_config_issue", ["quote", pkg.name], ["quote", `${rel}: ${issue}`]]);
        }
      }
    }
  }
  return atoms;
}), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "vitest-config-missing-shared" ? `spread ...sharedVitestTestConfig() from ../../vitest.shared.ts inside test: { ... } and remove hardcoded testTimeout/fsModuleCachePath overrides in ${violation.subject} (${violation.detail})` : undefined), "name": "vitest-shared-config" };
