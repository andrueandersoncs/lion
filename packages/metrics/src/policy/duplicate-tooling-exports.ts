// Generated from specs/metrics/policy-duplicate-tooling-exports.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension that detects non-delegating duplicate exported function definitions across tooling packages (`packages/history/src`, `packages/metrics/src`, `packages/site-runtime/src`) using TypeScript's AST parser. Thin forwarding shims (`export const f = fImpl`, `export const f = (x) => fImpl(x)`, or `export function f(x) { return fImpl(x); }` calling an imported symbol) are allowed so backward-compatible re-exports never trigger false positives, while parallel worktrees implementing the same helper independently are caught automatically at `bun run policy` and `.husky/pre-commit` time.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { hasExportModifier } from "../policy-ast-helpers.ts";
import type { PolicyExtensionSpec } from "./types.ts";
import { type ConciseBody, createSourceFile, type Expression, isArrowFunction, isBlock, isCallExpression, isFunctionDeclaration, isFunctionExpression, isIdentifier, isImportDeclaration, isNamedImports, isReturnStatement, isVariableStatement, ScriptTarget, type SourceFile } from "typescript";

export interface ToolingExportDef {
  readonly file: string;
  readonly symbol: string;
}

const TOOLING_SRC_ROOTS = ["packages/history/src", "packages/metrics/src", "packages/site-runtime/src"] as const;

const TOOLING_CLI_ROOTS = ["packages/history", "packages/metrics", "packages/site-runtime"] as const;

const collectToolingTsFiles = (repoRoot: string): readonly string[] => {
  const out = [] as string[];
  const walk = (dir: string) => {
  if (!(existsSync(dir))) {
    {
      return;
    }
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      if (entry.isDirectory()) {
        {
          if ((entry.name !== "tests") && (entry.name !== "node_modules")) {
            {
              walk(join(dir, entry.name));
            }
          }
        }
      } else if (((entry.isFile() && entry.name.endsWith(".ts")) && !(entry.name.endsWith(".test.ts"))) && !(entry.name.endsWith(".d.ts"))) {
        {
          out.push(join(dir, entry.name));
        }
      }
    }
  }
};
  for (const relRoot of TOOLING_SRC_ROOTS) {
    {
      walk(join(repoRoot, relRoot));
    }
  }
  for (const cliRoot of TOOLING_CLI_ROOTS) {
    {
      const cliDir = join(repoRoot, cliRoot);
      if (!(existsSync(cliDir))) {
        continue;
      }
      for (const entry of readdirSync(cliDir, { "withFileTypes": true })) {
        if (entry.isFile() && entry.name.endsWith(".ts") && !(entry.name.endsWith(".test.ts")) && !(entry.name.endsWith(".d.ts")) && (entry.name !== "vitest.config.ts")) {
          out.push(join(cliDir, entry.name));
        }
      }
    }
  }
  return out.sort();
};

const collectImportedIdentifiers = (sourceFile: SourceFile): Set<string> => {
  const imported = new Set<string>();
  for (const stmt of sourceFile.statements) {
    {
      if (!(isImportDeclaration(stmt))) {
        {
          continue;
        }
      }
      const bindings = stmt.importClause?.namedBindings;
      if ((bindings !== undefined) && isNamedImports(bindings)) {
        {
          for (const el of bindings.elements) {
            {
              imported.add(el.name.text);
            }
          }
        }
      }
    }
  }
  return imported;
};

const singleReturnExpression = (body: ConciseBody | undefined): Expression | undefined => {
  if (body === undefined) {
    {
      return undefined;
    }
  }
  if (!(isBlock(body))) {
    {
      return body;
    }
  }
  if (body.statements.length !== 1) {
    {
      return undefined;
    }
  }
  const only = body.statements[0];
  return (only !== undefined) && isReturnStatement(only) ? only.expression : undefined;
};

const isImportedCall = (expr: Expression | undefined, importedIds: ReadonlySet<string>): boolean =>
  (((expr !== undefined) && isCallExpression(expr)) && isIdentifier(expr.expression)) && importedIds.has(expr.expression.text);

const isThinFunctionDelegation = (body: ConciseBody | undefined, importedIds: ReadonlySet<string>): boolean =>
  isImportedCall(singleReturnExpression(body), importedIds);

const isThinInitializerDelegation = (init: Expression, importedIds: ReadonlySet<string>): boolean => {
  if (isIdentifier(init)) {
    {
      return importedIds.has(init.text);
    }
  }
  if (isArrowFunction(init) || isFunctionExpression(init)) {
    {
      return isThinFunctionDelegation(init.body, importedIds);
    }
  }
  return false;
};

export const extractNonDelegatingExportedFunctions = (sourceText: string, fileName = "module.ts"): readonly string[] => {
  const sf = createSourceFile(fileName, sourceText, ScriptTarget.Latest, true);
  const importedIds = collectImportedIdentifiers(sf);
  const symbols = [] as string[];
  for (const stmt of sf.statements) {
    {
      if (!(hasExportModifier(stmt))) {
        {
          continue;
        }
      }
      if ((isFunctionDeclaration(stmt) && (stmt.name !== undefined)) && !(isThinFunctionDelegation(stmt.body, importedIds))) {
        {
          symbols.push(stmt.name.text);
        }
      } else if (isVariableStatement(stmt)) {
        {
          for (const decl of stmt.declarationList.declarations) {
            {
              if (((isIdentifier(decl.name) && (decl.initializer !== undefined)) && (isArrowFunction(decl.initializer) || isFunctionExpression(decl.initializer))) && !(isThinInitializerDelegation(decl.initializer, importedIds))) {
                {
                  symbols.push(decl.name.text);
                }
              }
            }
          }
        }
      }
    }
  }
  return symbols;
};

export const collectNonDelegatingToolingExports = (repoRoot: string): readonly ToolingExportDef[] => {
  const defs = [] as ToolingExportDef[];
  for (const fullPath of collectToolingTsFiles(repoRoot)) {
    {
      const relPath = (relative(repoRoot, fullPath)).replaceAll("\\", "/");
      const raw = readFileSync(fullPath, "utf8");
      for (const symbol of extractNonDelegatingExportedFunctions(raw, relPath)) {
        {
          defs.push({ "file": relPath, symbol });
        }
      }
    }
  }
  return defs;
};

export const duplicateToolingExportsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => (collectNonDelegatingToolingExports(repoRoot)).map(((def) => ["tooling_symbol_def", ["quote", def.file], ["quote", def.symbol]]))), "name": "duplicate-tooling-exports" };
