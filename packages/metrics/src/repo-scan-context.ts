/**
 * Shared stat-validated repository scanning context caching file text, TypeScript SourceFiles, and canonical .gitattributes merge-driver entries for @lionlang/metrics.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import {
  createSourceFile,
  forEachChild,
  type Node,
  ScriptKind,
  ScriptTarget,
  type SourceFile,
} from "typescript";

const isCacheHitFresh = (
  cachedMtimeMs: number,
  currentMtimeMs: number,
  cachedSize: number,
  currentSize: number
): boolean => cachedMtimeMs === currentMtimeMs && cachedSize === currentSize;

export interface GitattributesMergeEntry {
  readonly driver: string;
  readonly pattern: string;
}

export interface CachedTextEntry {
  readonly mtimeMs: number;
  readonly size: number;
  readonly text: string;
}

export interface CachedAstEntry {
  readonly mtimeMs: number;
  readonly sf: SourceFile;
  readonly size: number;
}

export interface RepoScanContext {
  readonly clear: () => void;
  readonly parseGitattributes: () => readonly GitattributesMergeEntry[];
  readonly parseSourceFile: (
    relOrAbsPath: string,
    scriptKind?: ScriptKind
  ) => SourceFile;
  readonly parseSourceText: (
    fileName: string,
    sourceText: string,
    scriptKind?: ScriptKind
  ) => SourceFile;
  readonly readText: (relOrAbsPath: string) => string;
  readonly repoRoot: string;
}

const GITATTRIBUTES_WS_RE = /\s+/;

const GITATTRIBUTES_MERGE_TOKEN_RE = /^merge=(.+)$/;

const DEFAULT_CONTEXTS: Map<string, RepoScanContext> = new Map<
  string,
  RepoScanContext
>();

/** Infers the TypeScript ScriptKind from a file path extension. */
export const inferScriptKind = (filePath: string): ScriptKind => {
  if (filePath.endsWith(".tsx")) {
    return ScriptKind.TSX;
  }
  if (filePath.endsWith(".jsx")) {
    return ScriptKind.JSX;
  }
  if (
    filePath.endsWith(".js") ||
    filePath.endsWith(".mjs") ||
    filePath.endsWith(".cjs")
  ) {
    return ScriptKind.JS;
  }
  return ScriptKind.TS;
};

/** Canonical single parser for .gitattributes `merge=<driver>` declarations preserving declaration order. */
export const parseGitattributesEntries = (
  text: string
): readonly GitattributesMergeEntry[] => {
  const results = [] as GitattributesMergeEntry[];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }
    const tokens = line.split(GITATTRIBUTES_WS_RE);
    const pattern = tokens[0];
    if (pattern === undefined || pattern.length === 0 || tokens.length < 2) {
      continue;
    }
    for (const token of tokens.slice(1)) {
      const match = GITATTRIBUTES_MERGE_TOKEN_RE.exec(token);
      if (match !== null && match[1] !== undefined) {
        results.push({ driver: match[1] as string, pattern });
      }
    }
  }
  return results;
};

/** Visits every AST node in a TypeScript SourceFile iteratively without recursion-depth overhead. */
export const walkAstNodes = (
  sf: SourceFile,
  visitor: (node: Node) => void
): void => {
  const stack = [sf] as Node[];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) {
      continue;
    }
    visitor(node);
    forEachChild(node, (child: Node) => {
      stack.push(child);
    });
  }
};

const resolveScanPath = (repoRoot: string, relOrAbsPath: string): string =>
  isAbsolute(relOrAbsPath) ? relOrAbsPath : join(repoRoot, relOrAbsPath);

/** Creates a stat-validated cached repository scan context sharing file reads, TypeScript SourceFiles, and .gitattributes parsing across scanners. */
export const createRepoScanContext = (repoRoot: string): RepoScanContext => {
  const root = resolve(repoRoot);
  const textCache = new Map<string, CachedTextEntry>();
  const astCache = new Map<string, CachedAstEntry>();
  const readText = (relOrAbsPath: string): string => {
    const fullPath = resolveScanPath(root, relOrAbsPath);
    const st = statSync(fullPath);
    const cached = textCache.get(fullPath);
    if (
      cached !== undefined &&
      isCacheHitFresh(cached.mtimeMs, st.mtimeMs, cached.size, st.size)
    ) {
      return cached.text;
    }
    const text = readFileSync(fullPath, "utf8");
    textCache.set(fullPath, { mtimeMs: st.mtimeMs, size: st.size, text });
    return text;
  };
  const parseSourceText = (
    fileName: string,
    sourceText: string,
    scriptKind?: ScriptKind
  ): SourceFile =>
    createSourceFile(
      fileName,
      sourceText,
      ScriptTarget.Latest,
      true,
      scriptKind ?? inferScriptKind(fileName)
    );
  const parseSourceFile = (
    relOrAbsPath: string,
    scriptKind?: ScriptKind
  ): SourceFile => {
    const fullPath = resolveScanPath(root, relOrAbsPath);
    const kind = scriptKind ?? inferScriptKind(fullPath);
    const key = `${fullPath}:${kind}`;
    const st = statSync(fullPath);
    const cached = astCache.get(key);
    if (
      cached !== undefined &&
      isCacheHitFresh(cached.mtimeMs, st.mtimeMs, cached.size, st.size)
    ) {
      return cached.sf;
    }
    const text = readText(fullPath);
    const sf = parseSourceText(relOrAbsPath, text, kind);
    astCache.set(key, { mtimeMs: st.mtimeMs, sf, size: st.size });
    return sf;
  };
  const parseGitattributes = (): readonly GitattributesMergeEntry[] => {
    const gaPath = join(root, ".gitattributes");
    if (!existsSync(gaPath)) {
      return [];
    }
    return parseGitattributesEntries(readText(gaPath));
  };
  const clear = (): void => {
    textCache.clear();
    astCache.clear();
  };
  return {
    clear,
    parseGitattributes,
    parseSourceFile,
    parseSourceText,
    readText,
    repoRoot: root,
  };
};

/** Returns the process-cached stat-validated RepoScanContext for repoRoot. */
export const getDefaultRepoScanContext = (
  repoRoot: string
): RepoScanContext => {
  const root = resolve(repoRoot);
  const existing = DEFAULT_CONTEXTS.get(root);
  if (existing !== undefined) {
    return existing;
  }
  const created = createRepoScanContext(root);
  DEFAULT_CONTEXTS.set(root, created);
  return created;
};
