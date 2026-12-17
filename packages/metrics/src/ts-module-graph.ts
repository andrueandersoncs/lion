/**
 * Canonical TypeScript module-graph utilities for @lionlang/metrics:
 * non-test workspace file enumeration, relative TS/TSX import resolution,
 * runtime import edge extraction, and local import closure traversal.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  isExportDeclaration,
  isImportDeclaration,
  isNamedExports,
  isNamedImports,
  isStringLiteral,
  type SourceFile,
} from "typescript";
import { getDefaultRepoScanContext } from "./repo-scan-context.ts";

const PACKAGE_PREFIX_RE = /^packages\/[^/]+\//;
const JS_EXT_RE = /\.(?:[cm]?js)$/;
const SKIP_DIRS = new Set([
  ".cache",
  ".git",
  ".nitro",
  ".output",
  ".tanstack",
  ".turbo",
  ".vinxi",
  ".wrangler",
  "coverage",
  "dist",
  "dist-ssr",
  "node_modules",
]);

const scopePrefixFor = (entryRel: string): string => {
  const m = PACKAGE_PREFIX_RE.exec(entryRel);
  return m === null ? "" : m[0];
};

const isTestRelPath = (relPath: string): boolean =>
  relPath.includes("/tests/") ||
  relPath.endsWith(".test.ts") ||
  relPath.endsWith(".test.tsx");

const walkPackageDir = (repoRoot: string, relDir: string, out: string[]) => {
  const absDir = join(repoRoot, relDir);
  if (!existsSync(absDir)) {
    return;
  }
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const childRel = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      walkPackageDir(repoRoot, childRel, out);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.endsWith(".d.ts") &&
      !isTestRelPath(childRel)
    ) {
      out.push(childRel);
    }
  }
};

/** Returns sorted non-test `.ts`/`.tsx` source paths across all workspace packages. */
export const listNonTestPackageTs = (repoRoot: string): string[] => {
  const pkgsDir = join(repoRoot, "packages");
  const out: string[] = [];
  if (!existsSync(pkgsDir)) {
    return out;
  }
  for (const entry of readdirSync(pkgsDir, { withFileTypes: true })) {
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
      walkPackageDir(repoRoot, `packages/${entry.name}`, out);
    }
  }
  out.sort();
  return out;
};

/** Resolves a relative TS/TSX import or re-export specifier within the repository and package scope boundary. */
export const resolveRelativeTsFile = (
  repository: string,
  fromRel: string,
  specifier: string,
  scopePrefix: string
): string | undefined => {
  if (!(specifier.startsWith("./") || specifier.startsWith("../"))) {
    return undefined;
  }
  const baseDir = dirname(resolve(repository, fromRel));
  const rawTarget = resolve(baseDir, specifier);
  const withoutJs = rawTarget.replace(JS_EXT_RE, "");
  const candidates =
    rawTarget === withoutJs
      ? [
          rawTarget,
          `${rawTarget}.ts`,
          `${rawTarget}.tsx`,
          join(rawTarget, "index.ts"),
          join(rawTarget, "index.tsx"),
        ]
      : [rawTarget, `${withoutJs}.ts`, `${withoutJs}.tsx`];
  for (const candidate of candidates) {
    const rel = relative(repository, candidate).replaceAll("\\", "/");
    if (
      rel.startsWith("..") ||
      isAbsolute(rel) ||
      (scopePrefix.length > 0 && !rel.startsWith(scopePrefix))
    ) {
      continue;
    }
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return rel;
    }
  }
  return undefined;
};

const isTypeOnlyStmt = (stmt: SourceFile["statements"][number]): boolean => {
  if (isImportDeclaration(stmt)) {
    const clause = stmt.importClause;
    if (clause === undefined) {
      return false;
    }
    if (clause.isTypeOnly) {
      return true;
    }
    if (
      clause.name === undefined &&
      clause.namedBindings !== undefined &&
      isNamedImports(clause.namedBindings) &&
      clause.namedBindings.elements.length > 0
    ) {
      return clause.namedBindings.elements.every((el) => el.isTypeOnly);
    }
    return false;
  }
  if (isExportDeclaration(stmt)) {
    if (stmt.isTypeOnly) {
      return true;
    }
    if (
      stmt.exportClause !== undefined &&
      isNamedExports(stmt.exportClause) &&
      stmt.exportClause.elements.length > 0
    ) {
      return stmt.exportClause.elements.every((el) => el.isTypeOnly);
    }
  }
  return false;
};

/** Extracts static module specifiers from top-level import and export declarations of a parsed SourceFile. */
export const collectLocalSpecifiersFromSourceFile = (
  sf: SourceFile,
  starExportsOnly = false,
  runtimeOnly = false
): readonly string[] => {
  const out: string[] = [];
  for (const stmt of sf.statements) {
    if (runtimeOnly && isTypeOnlyStmt(stmt)) {
      continue;
    }
    if (
      !starExportsOnly &&
      isImportDeclaration(stmt) &&
      isStringLiteral(stmt.moduleSpecifier)
    ) {
      out.push(stmt.moduleSpecifier.text);
    } else if (
      isExportDeclaration(stmt) &&
      stmt.moduleSpecifier !== undefined &&
      isStringLiteral(stmt.moduleSpecifier) &&
      (!starExportsOnly || stmt.exportClause === undefined)
    ) {
      out.push(stmt.moduleSpecifier.text);
    }
  }
  return out;
};

/** Extracts sorted relative runtime import edges `[fromRel, toRel]` across a list of workspace TS files. */
export const collectRuntimeImportEdges = (
  repoRoot: string,
  files: readonly string[]
): readonly (readonly [string, string])[] => {
  const ctx = getDefaultRepoScanContext(repoRoot);
  const fileSet = new Set(files);
  const seen = new Set<string>();
  const edges: [string, string][] = [];
  for (const file of files) {
    const sf = ctx.parseSourceFile(file);
    const scope = scopePrefixFor(file);
    for (const spec of collectLocalSpecifiersFromSourceFile(sf, false, true)) {
      const target = resolveRelativeTsFile(repoRoot, file, spec, scope);
      if (target !== undefined && target !== file && fileSet.has(target)) {
        const key = `${file}\u0000${target}`;
        if (!seen.has(key)) {
          seen.add(key);
          edges.push([file, target]);
        }
      }
    }
  }
  edges.sort((a, b) =>
    a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])
  );
  return edges;
};

/** Resolves the deterministic, cycle-safe local relative TypeScript import and re-export closure starting at entryPath. */
export const resolveLocalTsClosure = (
  repository: string,
  entryPath: string
): readonly string[] => {
  const full = resolve(repository, entryPath);
  const entryRel = relative(repository, full).replaceAll("\\", "/");
  if (
    entryRel.startsWith("..") ||
    isAbsolute(entryRel) ||
    !existsSync(full) ||
    !statSync(full).isFile()
  ) {
    return [];
  }
  const ctx = getDefaultRepoScanContext(repository);
  const scopePrefix = scopePrefixFor(entryRel);
  const visited = new Set([entryRel]);
  const queue = [entryRel];
  while (queue.length > 0) {
    const cur = queue.shift() as string;
    const sf = ctx.parseSourceFile(cur);
    for (const spec of collectLocalSpecifiersFromSourceFile(sf, false)) {
      const target = resolveRelativeTsFile(repository, cur, spec, scopePrefix);
      if (target !== undefined && !visited.has(target)) {
        visited.add(target);
        queue.push(target);
      }
    }
  }
  const rest = [...visited].filter((p) => p !== entryRel).sort();
  return [entryRel, ...rest];
};
