// Generated from specs/metrics/policy-unused-kernel-exports.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension collecting verified-kernel exported functions, intra-module call edges across all top-level declarations, and cross-file production references for transitive Lion Datalog reachability enforcement.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createSourceFile, forEachChild, isFunctionDeclaration, isIdentifier, isVariableStatement, type Node, ScriptKind, ScriptTarget } from "typescript";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import { isBarrelReexportPath, isExportUnreachableViolation, isProductionTsPath } from "../unused-kernel-exports-kernel.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface KernelSpecEntry {
  readonly exportedConstants: readonly string[];
  readonly exportedFunctions: readonly string[];
  readonly target: string;
}

export interface RawSpecShape {
  readonly constants?: readonly { readonly export?: boolean; readonly name?: string }[];
  readonly functions?: readonly { readonly export?: boolean; readonly name?: string }[];
  readonly target?: string;
  readonly tier?: string;
}

const SKIP_DIRS: ReadonlySet<string> = new Set(["node_modules", "dist", ".turbo", ".cache", ".output"]);

const IDENT_TOKEN_RE: RegExp = /[A-Za-z_$][A-Za-z0-9_$]*/g;

const BARREL_REEXPORT_RE: RegExp = /export\s*\{[^}]*\}\s*from\s*["'][^"']+["'];?/g;

/** Walks packages/ under repoRoot and returns sorted non-test TypeScript production paths. */
export const collectProductionTsFiles = (repoRoot: string): readonly string[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    return [];
  }
  const out = [] as string[];
  const walk = (dir: string) => {
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      if (SKIP_DIRS.has(entry.name)) {
        continue;
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        {
          const rel = (relative(repoRoot, full)).replaceAll("\\", "/");
          if (isProductionTsPath(rel)) {
            out.push(rel);
          }
        }
      }
    }
  }
};
  walk(packagesDir);
  return out.sort();
};

const extractIdentifierTokens = (relPath: string, sourceText: string): ReadonlySet<string> => {
  const cleaned = isBarrelReexportPath(relPath) ? sourceText.replace(BARREL_REEXPORT_RE, "") : sourceText;
  const tokens = new Set<string>();
  for (const match of cleaned.matchAll(IDENT_TOKEN_RE)) {
    tokens.add(match[0]);
  }
  return tokens;
};

const collectNodeIdentifiers = (root: Node): Set<string> => {
  const ids = new Set<string>();
  const stack = [root] as Node[];
  while (stack.length > 0) {
    {
      const cur = stack.pop();
      if (cur === undefined) {
        continue;
      }
      if (isIdentifier(cur)) {
        ids.add(cur.text);
      }
      forEachChild(cur, ((child: Node) => {
  stack.push(child);
}));
    }
  }
  return ids;
};

/** Extracts intra-module [caller, callee] identifier reference edges across all top-level function and variable declarations. */
export const extractInternalCallEdges = (fileName: string, sourceText: string): readonly (readonly [string, string])[] => {
  const sf = createSourceFile(fileName, sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  const decls = new Map<string, Set<string>>();
  for (const stmt of sf.statements) {
    {
      if (isFunctionDeclaration(stmt) && (stmt.name !== undefined) && (stmt.body !== undefined)) {
        {
          const fnIds = collectNodeIdentifiers(stmt.body);
          fnIds.delete(stmt.name.text);
          decls.set(stmt.name.text, fnIds);
        }
      } else if (isVariableStatement(stmt)) {
        {
          for (const decl of stmt.declarationList.declarations) {
            {
              if (isIdentifier(decl.name) && (decl.initializer !== undefined)) {
                {
                  const varIds = collectNodeIdentifiers(decl.initializer);
                  varIds.delete(decl.name.text);
                  decls.set(decl.name.text, varIds);
                }
              }
            }
          }
        }
      }
    }
  }
  const edges = [] as (readonly [string, string])[];
  for (const entry of decls.entries()) {
    {
      const caller = entry[0];
      const refs = entry[1];
      for (const callee of refs) {
        if (decls.has(callee)) {
          edges.push([caller, callee]);
        }
      }
    }
  }
  return edges;
};

const parseVerifiedKernelSpec = (rawText: string): KernelSpecEntry | undefined => {
  let parsed = undefined as RawSpecShape | undefined;
  try {
    parsed = JSON.parse(rawText) as RawSpecShape;
  } catch (err) {
    return undefined;
  }
  if ((parsed === undefined) || (parsed.tier !== "verified-kernel") || ((typeof parsed.target) !== "string")) {
    return undefined;
  }
  const exportedFunctions = [] as string[];
  for (const fn of parsed.functions ?? []) {
    if ((fn.export !== false) && ((typeof fn.name) === "string")) {
      exportedFunctions.push(fn.name);
    }
  }
  const exportedConstants = [] as string[];
  for (const cn of parsed.constants ?? []) {
    if ((cn.export !== false) && ((typeof cn.name) === "string")) {
      exportedConstants.push(cn.name);
    }
  }
  return { exportedConstants, exportedFunctions, "target": parsed.target };
};

const symbolReferencedExternally = (target: string, symbol: string, tokenMap: ReadonlyMap<string, ReadonlySet<string>>): boolean => {
  for (const entry of tokenMap.entries()) {
    {
      if (entry[0] === target) {
        continue;
      }
      if (entry[1].has(symbol)) {
        return true;
      }
    }
  }
  return false;
};

/** Computes transitive intra-module reachability from production callers and returns non-grandfathered unreachable exports via isExportUnreachableViolation. */
export const findViolatingUnreachableExports = (exportedFunctions: readonly string[], internalEdges: readonly (readonly [string, string])[], prodCalled: ReadonlySet<string>, grandfathered: ReadonlySet<string>): readonly string[] => {
  const adj = new Map<string, string[]>();
  for (const edge of internalEdges) {
    {
      const caller = edge[0];
      const callee = edge[1];
      const list = adj.get(caller) ?? ([] as string[]);
      list.push(callee);
      adj.set(caller, list);
    }
  }
  const reached = new Set<string>(prodCalled);
  const queue = Array.from(prodCalled);
  while (queue.length > 0) {
    {
      const cur = queue.shift();
      if (cur === undefined) {
        continue;
      }
      for (const nxt of adj.get(cur) ?? []) {
        if (!(reached.has(nxt))) {
          {
            reached.add(nxt);
            queue.push(nxt);
          }
        }
      }
    }
  }
  const violations = [] as string[];
  for (const fn of exportedFunctions) {
    if (isExportUnreachableViolation(reached.has(fn), grandfathered.has(fn))) {
      violations.push(fn);
    }
  }
  return violations;
};

/** Collects kernel_export, kernel_internal_call, and kernel_prod_call Datalog atoms across all verified-kernel specs. */
export const collectUnusedKernelExportAtoms = (repoRoot: string): readonly unknown[] => {
  const specFiles = listSpecFilesRecursive(repoRoot);
  if (specFiles.length === 0) {
    return [];
  }
  const prodFiles = collectProductionTsFiles(repoRoot);
  const tokenMap = new Map<string, ReadonlySet<string>>();
  for (const rel of prodFiles) {
    {
      const src = readFileSync(join(repoRoot, rel), "utf8");
      tokenMap.set(rel, extractIdentifierTokens(rel, src));
    }
  }
  const atoms = [] as unknown[];
  for (const absSpec of specFiles) {
    {
      const entry = parseVerifiedKernelSpec(readFileSync(absSpec, "utf8"));
      if (entry === undefined) {
        continue;
      }
      const absTarget = join(repoRoot, entry.target);
      if (!(existsSync(absTarget))) {
        continue;
      }
      const targetSrc = readFileSync(absTarget, "utf8");
      const edges = extractInternalCallEdges(entry.target, targetSrc);
      for (const edge of edges) {
        atoms.push(["kernel_internal_call", ["quote", entry.target], ["quote", edge[0]], ["quote", edge[1]]]);
      }
      for (const fn of entry.exportedFunctions) {
        {
          atoms.push(["kernel_export", ["quote", entry.target], ["quote", fn]]);
          if (symbolReferencedExternally(entry.target, fn, tokenMap)) {
            atoms.push(["kernel_prod_call", ["quote", entry.target], ["quote", fn]]);
          }
        }
      }
      for (const cn of entry.exportedConstants) {
        if (symbolReferencedExternally(entry.target, cn, tokenMap)) {
          atoms.push(["kernel_prod_call", ["quote", entry.target], ["quote", cn]]);
        }
      }
    }
  }
  return atoms;
};

const formatUnusedKernelExportHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "unused-kernel-export" ? `wire production callers to verified-kernel export \`${violation.subject}\` or remove the dead export instead of duplicating its logic inline (never widen grandfathered_unused_kernel_export)` : undefined;

export const unusedKernelExportsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => collectUnusedKernelExportAtoms(repoRoot)), "formatHint": formatUnusedKernelExportHint, "name": "unused-kernel-exports" };
