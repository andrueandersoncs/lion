/**
 * Modular policy extension that detects non-delegating duplicate exported
 * function definitions across tooling packages (`packages/history/src`,
 * `packages/metrics/src`, `packages/site-runtime/src`) using TypeScript's AST
 * parser.
 *
 * Thin forwarding shims (`export const f = fImpl`, `export const f = (x) => fImpl(x)`,
 * or `export function f(x) { return fImpl(x); }` calling an imported symbol)
 * are allowed so backward-compatible re-exports never trigger false positives,
 * while parallel worktrees implementing the same helper independently are
 * caught automatically at `bun run policy` and `.husky/pre-commit` time.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import type { PolicyExtensionSpec } from "./types.ts";

export interface ToolingExportDef {
  readonly file: string;
  readonly symbol: string;
}

const TOOLING_SRC_ROOTS = [
  "packages/history/src",
  "packages/metrics/src",
  "packages/site-runtime/src",
] as const;

const GENERATED_MARKER = "Generated from specs/";

const collectToolingTsFiles = (repoRoot: string): readonly string[] => {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) {
      return;
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name !== "tests" && entry.name !== "node_modules") {
          walk(join(dir, entry.name));
        }
      } else if (
        entry.isFile() &&
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts") &&
        !entry.name.endsWith(".d.ts")
      ) {
        out.push(join(dir, entry.name));
      }
    }
  };
  for (const relRoot of TOOLING_SRC_ROOTS) {
    walk(join(repoRoot, relRoot));
  }
  return out.sort();
};

const collectImportedIdentifiers = (sourceFile: ts.SourceFile): Set<string> => {
  const imported = new Set<string>();
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt)) {
      continue;
    }
    const bindings = stmt.importClause?.namedBindings;
    if (bindings !== undefined && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) {
        imported.add(el.name.text);
      }
    }
  }
  return imported;
};

const singleReturnExpression = (
  body: ts.ConciseBody | undefined
): ts.Expression | undefined => {
  if (body === undefined) {
    return undefined;
  }
  if (!ts.isBlock(body)) {
    return body;
  }
  if (body.statements.length !== 1) {
    return undefined;
  }
  const only = body.statements[0];
  return only !== undefined && ts.isReturnStatement(only)
    ? only.expression
    : undefined;
};

const isImportedCall = (
  expr: ts.Expression | undefined,
  importedIds: ReadonlySet<string>
): boolean =>
  expr !== undefined &&
  ts.isCallExpression(expr) &&
  ts.isIdentifier(expr.expression) &&
  importedIds.has(expr.expression.text);

const isThinFunctionDelegation = (
  body: ts.ConciseBody | undefined,
  importedIds: ReadonlySet<string>
): boolean => isImportedCall(singleReturnExpression(body), importedIds);

const isThinInitializerDelegation = (
  init: ts.Expression,
  importedIds: ReadonlySet<string>
): boolean => {
  if (ts.isIdentifier(init)) {
    return importedIds.has(init.text);
  }
  if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
    return isThinFunctionDelegation(init.body, importedIds);
  }
  return false;
};

const hasExportModifier = (stmt: ts.Statement): boolean => {
  const mods = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
  return mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
};

/**
 * Extracts non-delegating exported function definitions from a single
 * TypeScript source string via the TypeScript compiler AST.
 */
export const extractNonDelegatingExportedFunctions = (
  sourceText: string,
  fileName = "module.ts"
): readonly string[] => {
  if (sourceText.includes(GENERATED_MARKER)) {
    return [];
  }
  const sf = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true
  );
  const importedIds = collectImportedIdentifiers(sf);
  const symbols: string[] = [];
  for (const stmt of sf.statements) {
    if (!hasExportModifier(stmt)) {
      continue;
    }
    if (
      ts.isFunctionDeclaration(stmt) &&
      stmt.name !== undefined &&
      !isThinFunctionDelegation(stmt.body, importedIds)
    ) {
      symbols.push(stmt.name.text);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.initializer !== undefined &&
          (ts.isArrowFunction(decl.initializer) ||
            ts.isFunctionExpression(decl.initializer)) &&
          !isThinInitializerDelegation(decl.initializer, importedIds)
        ) {
          symbols.push(decl.name.text);
        }
      }
    }
  }
  return symbols;
};

/**
 * Walks all non-generated tooling source modules under `repoRoot` and returns
 * every `(file, symbol)` pair for non-delegating exported function definitions.
 */
export const collectNonDelegatingToolingExports = (
  repoRoot: string
): readonly ToolingExportDef[] => {
  const defs: ToolingExportDef[] = [];
  for (const fullPath of collectToolingTsFiles(repoRoot)) {
    const relPath = relative(repoRoot, fullPath).replaceAll("\\", "/");
    const raw = readFileSync(fullPath, "utf8");
    for (const symbol of extractNonDelegatingExportedFunctions(raw, relPath)) {
      defs.push({ file: relPath, symbol });
    }
  }
  return defs;
};

export const duplicateToolingExportsExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectNonDelegatingToolingExports(repoRoot).map((def) => [
      "tooling_symbol_def",
      ["quote", def.file],
      ["quote", def.symbol],
    ]),
  name: "duplicate-tooling-exports",
};
