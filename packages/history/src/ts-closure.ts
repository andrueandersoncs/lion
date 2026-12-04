// Generated from specs/history/ts-closure.lion.json by `bun run extract`. Do not edit by hand.
/**
 * TypeScript AST-based local relative import and star re-export closure resolver for refactoring-invariant history probes (repo/read-closure and repo/exports).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { default as ts } from "typescript";

const PACKAGE_PREFIX_RE = /^packages\/[^/]+\//;

const JS_EXT_RE = /\.(?:[cm]?js)$/;

const scopePrefixFor = (entryRel: string): string => {
  const m = PACKAGE_PREFIX_RE.exec(entryRel);
  return m === null ? "" : m[0];
};

/** Resolves a relative TS/TSX import or re-export specifier within the repository and package scope boundary. */
export const resolveRelativeTsFile = (repository: string, fromRel: string, specifier: string, scopePrefix: string): string | undefined => {
  if (!((specifier.startsWith("./") || specifier.startsWith("../")))) {
    return undefined;
  }
  const baseDir = dirname(resolve(repository, fromRel));
  const rawTarget = resolve(baseDir, specifier);
  const withoutJs = rawTarget.replace(JS_EXT_RE, "");
  const candidates = rawTarget === withoutJs ? [rawTarget, `${rawTarget}.ts`, `${rawTarget}.tsx`, join(rawTarget, "index.ts"), join(rawTarget, "index.tsx")] : [rawTarget, `${withoutJs}.ts`, `${withoutJs}.tsx`];
  for (const candidate of candidates) {
    const rel = (relative(repository, candidate)).replaceAll("\\", "/");
    if (rel.startsWith("..") || isAbsolute(rel) || ((scopePrefix.length > 0) && !(rel.startsWith(scopePrefix)))) {
      continue;
    }
    if (existsSync(candidate) && (statSync(candidate)).isFile()) {
      return rel;
    }
  }
  return undefined;
};

/** Extracts static module specifiers from top-level TypeScript import and export declarations using ts.createSourceFile. */
export const collectLocalSpecifiers = (source: string, starExportsOnly = false): readonly string[] => {
  const sf = ts.createSourceFile("module.ts", source, ts.ScriptTarget.Latest, false);
  const out = [] as string[];
  for (const stmt of sf.statements) {
    if (!(starExportsOnly) && ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      out.push(stmt.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(stmt) && (stmt.moduleSpecifier !== undefined) && ts.isStringLiteral(stmt.moduleSpecifier) && (!(starExportsOnly) || (stmt.exportClause === undefined))) {
      out.push(stmt.moduleSpecifier.text);
    }
  }
  return out;
};

/** Resolves the deterministic, cycle-safe local relative TypeScript import and re-export closure starting at entryPath, bounded to the entry file's workspace package directory. */
export const resolveLocalTsClosure = (repository: string, entryPath: string): readonly string[] => {
  const full = resolve(repository, entryPath);
  const entryRel = (relative(repository, full)).replaceAll("\\", "/");
  if (entryRel.startsWith("..") || isAbsolute(entryRel) || !(existsSync(full)) || !((statSync(full)).isFile())) {
    return [];
  }
  const scopePrefix = scopePrefixFor(entryRel);
  const visited = new Set([entryRel]) as Set<string>;
  const queue = [entryRel] as string[];
  while (queue.length > 0) {
    const cur = queue.shift() as string;
    const source = readFileSync(resolve(repository, cur), "utf8");
    for (const spec of collectLocalSpecifiers(source)) {
      const target = resolveRelativeTsFile(repository, cur, spec, scopePrefix);
      if ((target !== undefined) && !(visited.has(target))) {
        {
          visited.add(target);
          queue.push(target);
        }
      }
    }
  }
  const rest = (([...(visited)]).filter(((p) => p !== entryRel))).sort();
  return [entryRel, ...(rest)];
};

/** Collects sorted public TypeScript exports from entryPath, following local relative export * from re-exports transitively. */
export const collectExportsWithStarReExports = (repository: string, entryPath: string, initialSource: string, extractExports: (source: string) => readonly string[]): readonly string[] => {
  const full = resolve(repository, entryPath);
  const entryRel = (relative(repository, full)).replaceAll("\\", "/");
  const scopePrefix = scopePrefixFor(entryRel);
  const names = new Set(extractExports(initialSource)) as Set<string>;
  const visited = new Set([entryRel]) as Set<string>;
  const queue = [[entryRel, initialSource]] as (readonly [string, string])[];
  while (queue.length > 0) {
    const pair = queue.shift() as readonly [string, string];
    const cur = pair[0];
    const src = pair[1];
    for (const spec of collectLocalSpecifiers(src, true)) {
      const target = resolveRelativeTsFile(repository, cur, spec, scopePrefix);
      if ((target !== undefined) && !(visited.has(target))) {
        {
          visited.add(target);
          const targetSource = readFileSync(resolve(repository, target), "utf8");
          for (const name of extractExports(targetSource)) {
            names.add(name);
          }
          queue.push([target, targetSource]);
        }
      }
    }
  }
  return ([...(names)]).sort();
};
