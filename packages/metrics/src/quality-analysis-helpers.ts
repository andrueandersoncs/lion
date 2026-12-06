// Generated from specs/metrics/quality-analysis-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Acyclic leaf helpers extracted from quality-analysis for repo walking, AST/JSON normalization, identifier collection, connected-component counting, hashing, import resolution, and stemming.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { forEachChild, isIdentifier, isNoSubstitutionTemplateLiteral, isNumericLiteral, isStringLiteral, type Node } from "typescript";

const SKIP_DIRS = new Set(["node_modules", "dist", ".turbo", ".git"]);

/** Recursively lists POSIX relative file paths under dir, skipping node_modules, dist, .turbo, and .git. */
export const walkRepoFiles = (repoRoot: string, relDir: string): string[] => {
  const out: string[] = [];
  const start = join(repoRoot, relDir);
  if (!(existsSync(start))) {
    return out;
  }
  const stack: string[] = [start];
  while (stack.length > 0) {
    {
      const cur = stack.pop();
      if (cur === undefined) {
        continue;
      }
      for (const entry of readdirSync(cur, { "withFileTypes": true })) {
        {
          if (SKIP_DIRS.has(entry.name)) {
            continue;
          }
          const full = join(cur, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else {
            out.push((relative(repoRoot, full)).replaceAll("\\", "/"));
          }
        }
      }
    }
  }
  out.sort();
  return out;
};

/** Counts total JSON AST nodes in a Lion expression. */
export const countJsonNodes = (node: unknown): number => {
  if (Array.isArray(node)) {
    {
      let sum: number = 1;
      for (const item of node) {
        sum += countJsonNodes(item);
      }
      return sum;
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    {
      let sum: number = 1;
      for (const val of Object.values((node as Record<string, unknown>))) {
        sum += countJsonNodes(val);
      }
      return sum;
    }
  }
  return 1;
};

/** Alpha-normalizes a Lion spec expression by renaming bound parameters to positional placeholders. */
export const normalizeSpecExpr = (node: unknown, paramMap: ReadonlyMap<string, string>): unknown => {
  if ((typeof node) === "string") {
    return paramMap.has(node) ? paramMap.get(node) : node;
  }
  if (Array.isArray(node)) {
    {
      if (node[0] === "quote") {
        return node;
      }
      if ((node[0] === "lambda") && Array.isArray(node[1])) {
        {
          const next = new Map<string, string>(paramMap);
          const rawParams = node[1] as readonly unknown[];
          const normParams: string[] = [];
          let idx: number = 0;
          for (const p of rawParams) {
            {
              const key = (typeof p) === "string" ? p : (Array.isArray(p) ? String(p[0]) : String(p));
              const alias = `$l${paramMap.size + idx}`;
              next.set(key, alias);
              normParams.push(alias);
              idx += 1;
            }
          }
          const rest: unknown[] = ["lambda", normParams];
          for (const part of node.slice(2)) {
            rest.push(normalizeSpecExpr(part, next));
          }
          return rest;
        }
      }
      return node.map(((x) => normalizeSpecExpr(x, paramMap)));
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    {
      const entries = (Object.entries((node as Record<string, unknown>))).sort(((a, b) => a[0].localeCompare(b[0])));
      const outObj: Record<string, unknown> = {  };
      for (const pair of entries) {
        outObj[pair[0]] = normalizeSpecExpr(pair[1], paramMap);
      }
      return outObj;
    }
  }
  return node;
};

export const collectIdentifiers = (node: unknown, out: Set<string>): void => {
  if ((typeof node) === "string") {
    {
      out.add(node);
      return;
    }
  }
  if (Array.isArray(node)) {
    {
      if (node[0] === "quote") {
        return;
      }
      for (const item of node) {
        collectIdentifiers(item, out);
      }
      return;
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    for (const val of Object.values((node as Record<string, unknown>))) {
      collectIdentifiers(val, out);
    }
  }
};

/** Counts connected components of an undirected graph over nodes and edges. */
export const connectedComponentsCount = (nodes: readonly string[], edges: readonly (readonly [string, string])[]): number => {
  if (nodes.length <= 1) {
    return nodes.length;
  }
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) {
    adj.set(n, new Set<string>());
  }
  for (const edge of edges) {
    {
      const a = edge[0];
      const b = edge[1];
      const sa = adj.get(a);
      const sb = adj.get(b);
      if ((a !== b) && (sa !== undefined) && (sb !== undefined)) {
        {
          sa.add(b);
          sb.add(a);
        }
      }
    }
  }
  const visited = new Set<string>();
  let components: number = 0;
  for (const n of nodes) {
    {
      if (visited.has(n)) {
        continue;
      }
      components += 1;
      const stack: string[] = [n];
      visited.add(n);
      while (stack.length > 0) {
        {
          const cur = stack.pop();
          if (cur === undefined) {
            continue;
          }
          for (const nxt of adj.get(cur) ?? new Set<string>()) {
            if (!(visited.has(nxt))) {
              {
                visited.add(nxt);
                stack.push(nxt);
              }
            }
          }
        }
      }
    }
  }
  return components;
};

export const sha16 = (text: string): string =>
  (((createHash("sha256")).update(text)).digest("hex")).slice(0, 16);

export const countTsNodes = (node: Node): number => {
  let count: number = 1;
  forEachChild(node, ((child) => {
  count += countTsNodes(child);
}));
  return count;
};

export const normalizeTsNode = (node: Node, localMap: ReadonlyMap<string, string>): unknown => {
  if (isIdentifier(node)) {
    {
      const t = node.text;
      return localMap.has(t) ? localMap.get(t) : `ID:${t}`;
    }
  }
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return `STR:${node.text}`;
  }
  if (isNumericLiteral(node)) {
    return `NUM:${node.text}`;
  }
  const children: unknown[] = [];
  forEachChild(node, ((ch) => {
  children.push(normalizeTsNode(ch, localMap));
}));
  if (children.length === 0) {
    return `K:${node.kind}`;
  }
  return [node.kind, ...(children)];
};

export const resolveTsImport = (repoRoot: string, fromRel: string, spec: string, fileSet: ReadonlySet<string>): string | undefined => {
  const parts = fromRel.split("/");
  const pkg = parts[1] ?? "";
  let base: string = "";
  if (spec.startsWith("@/")) {
    base = `packages/${pkg}/src/${spec.slice(2)}`;
  } else if (spec.startsWith(".")) {
    base = ((relative(repoRoot, resolve(repoRoot, dirname(fromRel), spec))).replaceAll("\\", "/")).replace(/\.(m?js|cjs)$/, "");
  } else if (spec.startsWith("@lionlang/")) {
    {
      const sp = (spec.slice(10)).split("/");
      const tpkg = sp[0] ?? "";
      const sub = (sp.slice(1)).join("/");
      base = sub.length > 0 ? `packages/${tpkg}/src/${sub}` : `packages/${tpkg}/src/index`;
    }
  } else {
    return undefined;
  }
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  for (const c of candidates) {
    if (fileSet.has(c)) {
      return c;
    }
  }
  return undefined;
};

export const singularStem = (topic: string): string => {
  const low = topic.toLowerCase();
  if ((low.length > 4) && low.endsWith("ies")) {
    return `${low.slice(0, -3)}y`;
  }
  if ((low.length > 3) && low.endsWith("s") && !(low.endsWith("ss"))) {
    return low.slice(0, -1);
  }
  return low;
};
