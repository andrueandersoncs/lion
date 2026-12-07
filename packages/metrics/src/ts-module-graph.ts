// Generated from specs/metrics/ts-module-graph.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Canonical TypeScript module-graph utilities shared across @lionlang/metrics and @lionlang/history: relative TS/TSX import resolution, local import closure traversal, star re-export collection, and alpha-normalized AST function-clone collection.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { forEachChild, isArrowFunction, isExportDeclaration, isFunctionDeclaration, isFunctionExpression, isIdentifier, isImportDeclaration, isStringLiteral, isVariableDeclaration, type Node, type SourceFile } from "typescript";
import { countTsNodes, normalizeTsNode, sha16 } from "./quality-analysis-helpers.ts";
import { getDefaultRepoScanContext } from "./repo-scan-context.ts";

export interface TsFunctionCloneItem {
  readonly location: string;
  readonly name: string;
  readonly nodes: number;
}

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
    {
      const rel = (relative(repository, candidate)).replaceAll("\\", "/");
      if (rel.startsWith("..") || isAbsolute(rel) || ((scopePrefix.length > 0) && !(rel.startsWith(scopePrefix)))) {
        continue;
      }
      if (existsSync(candidate) && (statSync(candidate)).isFile()) {
        return rel;
      }
    }
  }
  return undefined;
};

/** Extracts static module specifiers from top-level import and export declarations of a parsed SourceFile. */
export const collectLocalSpecifiersFromSourceFile = (sf: SourceFile, starExportsOnly = false): readonly string[] => {
  const out = [] as string[];
  for (const stmt of sf.statements) {
    if (!(starExportsOnly) && isImportDeclaration(stmt) && isStringLiteral(stmt.moduleSpecifier)) {
      out.push(stmt.moduleSpecifier.text);
    } else if (isExportDeclaration(stmt) && (stmt.moduleSpecifier !== undefined) && isStringLiteral(stmt.moduleSpecifier) && (!(starExportsOnly) || (stmt.exportClause === undefined))) {
      out.push(stmt.moduleSpecifier.text);
    }
  }
  return out;
};

/** Extracts static module specifiers from top-level TypeScript import and export declarations using the shared RepoScanContext parser. */
export const collectLocalSpecifiers = (source: string, starExportsOnly = false): readonly string[] => {
  const ctx = getDefaultRepoScanContext(".");
  const sf = ctx.parseSourceText("module.ts", source);
  return collectLocalSpecifiersFromSourceFile(sf, starExportsOnly);
};

/** Resolves the deterministic, cycle-safe local relative TypeScript import and re-export closure starting at entryPath, bounded to the entry file's workspace package directory. */
export const resolveLocalTsClosure = (repository: string, entryPath: string): readonly string[] => {
  const full = resolve(repository, entryPath);
  const entryRel = (relative(repository, full)).replaceAll("\\", "/");
  if (entryRel.startsWith("..") || isAbsolute(entryRel) || !(existsSync(full)) || !((statSync(full)).isFile())) {
    return [];
  }
  const ctx = getDefaultRepoScanContext(repository);
  const scopePrefix = scopePrefixFor(entryRel);
  const visited = new Set([entryRel]) as Set<string>;
  const queue = [entryRel] as string[];
  while (queue.length > 0) {
    {
      const cur = queue.shift() as string;
      const sf = ctx.parseSourceFile(cur);
      for (const spec of collectLocalSpecifiersFromSourceFile(sf, false)) {
        {
          const target = resolveRelativeTsFile(repository, cur, spec, scopePrefix);
          if ((target !== undefined) && !((visited).has(target))) {
            (visited).add(target);
            queue.push(target);
          }
        }
      }
    }
  }
  const rest = (([...(visited)]).filter(((p) => p !== entryRel))).sort();
  return [entryRel, ...(rest)];
};

/** Collects sorted public TypeScript exports from entryPath, following local relative export * from re-exports transitively via RepoScanContext. */
export const collectExportsWithStarReExports = (repository: string, entryPath: string, initialSource: string, extractExports: (source: string) => readonly string[]): readonly string[] => {
  const full = resolve(repository, entryPath);
  const entryRel = (relative(repository, full)).replaceAll("\\", "/");
  const ctx = getDefaultRepoScanContext(repository);
  const scopePrefix = scopePrefixFor(entryRel);
  const names = new Set(extractExports(initialSource)) as Set<string>;
  const visited = new Set([entryRel]) as Set<string>;
  const queue = [[entryRel, initialSource]] as (readonly [string, string])[];
  while (queue.length > 0) {
    {
      const pair = queue.shift() as readonly [string, string];
      const cur = pair[0];
      const src = pair[1];
      for (const spec of collectLocalSpecifiers(src, true)) {
        {
          const target = resolveRelativeTsFile(repository, cur, spec, scopePrefix);
          if ((target !== undefined) && !((visited).has(target))) {
            (visited).add(target);
            const targetSource = ctx.readText(target);
            for (const name of extractExports(targetSource)) {
              (names).add(name);
            }
            queue.push([target, targetSource]);
          }
        }
      }
    }
  }
  return ([...(names)]).sort();
};

/** Walks a parsed TypeScript/JavaScript SourceFile and records alpha-normalized function body hashes for clone detection, returning the count of non-trivial functions seen. */
export const collectFunctionClonesFromSourceFile = (sf: SourceFile, location: string, cloneMap: Map<string, TsFunctionCloneItem[]>, minNodes = 18): number => {
  let nonTrivial: number = 0;
  const visit = (node: Node): void => {
  if ((isFunctionDeclaration(node) || isArrowFunction(node) || isFunctionExpression(node)) && (node.body !== undefined)) {
    const body = node.body as Node;
    const nodes = countTsNodes(body);
    if (nodes >= minNodes) {
      nonTrivial += 1;
      let name: string = "(anonymous)";
      if (isFunctionDeclaration(node) && (node.name !== undefined)) {
        name = node.name.text;
      } else if (isVariableDeclaration(node.parent) && isIdentifier(node.parent.name)) {
        name = node.parent.name.text;
      }
      const lmap = new Map<string, string>();
      let pidx: number = 0;
      for (const param of node.parameters) {
        {
          if (isIdentifier(param.name)) {
            (lmap).set(param.name.text, `$p${pidx}`);
          }
          pidx += 1;
        }
      }
      const h = sha16(JSON.stringify(normalizeTsNode(body, lmap)));
      const bucket = (cloneMap).get(h) ?? ([] as TsFunctionCloneItem[]);
      bucket.push({ location, name, nodes });
      (cloneMap).set(h, bucket);
    }
  }
  forEachChild(node, visit);
};
  visit(sf);
  return nonTrivial;
};
