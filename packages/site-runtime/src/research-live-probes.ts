/**
 * Offline deterministic live capability probe runner for research/probes/capabilities/*.json.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { logicError } from "@lionlang/core/errors/evaluation";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { over, overEffect } from "@lionlang/core/modules/lib/shared";
import { SPECIAL_FORM_NAMES } from "@lionlang/core/schemas/evaluation";
import { Effect, Schema } from "effect";
import {
  type BindingName,
  canHaveModifiers,
  createSourceFile,
  type ExportDeclaration,
  getModifiers,
  isBindingElement,
  isClassDeclaration,
  isEnumDeclaration,
  isExportDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isNamedExports,
  isNamespaceExport,
  isTypeAliasDeclaration,
  isVariableStatement,
  type Node,
  ScriptTarget,
  type Statement,
  SyntaxKind,
} from "typescript";
import { globToRegExp } from "./doc-probes.ts";

export interface ResearchCapabilityProbe {
  readonly feature: string;
  readonly id: string;
  readonly program: unknown;
  readonly run: string;
}

export interface ResearchCapabilityProbeResult {
  readonly error?: string;
  readonly feature: string;
  readonly file: string;
  readonly has: boolean | null;
  readonly id: string;
  readonly ok: boolean;
  readonly run: string;
}

export interface LiveCapabilityProbeReport {
  readonly duplicateFeatures: readonly string[];
  readonly duplicateIds: readonly string[];
  readonly failedCount: number;
  readonly results: readonly ResearchCapabilityProbeResult[];
  readonly validCount: number;
}

export const CAPABILITY_PROBES_DIR = "research/probes/capabilities";

const SKIPPED_DIRS = new Set([".claude", ".git", "node_modules", "dist"]);

const WHITESPACE_RUN_RE = /\s+/g;

const SPACE_BEFORE_PUNCT_RE = /\s+([()[\]{},;:.])/g;

const SPACE_AFTER_PUNCT_RE = /([()[\]{},;:.])\s+/g;

const LEADING_DOT_SLASH_RE = /^\.\//;

const HAS_GLOB_RE = /[*?]/;

const normalizeSnippet = (text: string): string =>
  text
    .replace(WHITESPACE_RUN_RE, " ")
    .replace(SPACE_BEFORE_PUNCT_RE, "$1")
    .replace(SPACE_AFTER_PUNCT_RE, "$1")
    .trim();

const insideRepo = (
  repository: string,
  relPath: string
): string | undefined => {
  const full = resolve(repository, relPath);
  const from = relative(repository, full);
  return from.startsWith("..") || isAbsolute(from) ? undefined : full;
};

const walkFiles = (
  root: string,
  dir: string,
  out: string[],
  dirCache: Map<string, readonly string[]> | undefined
): void => {
  if (dirCache !== undefined) {
    const cached = dirCache.get(dir);
    if (cached !== undefined) {
      for (const item of cached) {
        out.push(item);
      }
      return;
    }
  }
  if (!existsSync(dir)) {
    if (dirCache !== undefined) {
      dirCache.set(dir, []);
    }
    return;
  }
  const st = statSync(dir);
  if (st.isFile()) {
    const rel = relative(root, dir).replaceAll("\\", "/");
    if (dirCache !== undefined) {
      dirCache.set(dir, [rel]);
    }
    out.push(rel);
    return;
  }
  const localOut: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) {
      continue;
    }
    const next = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(root, next, localOut, dirCache);
    } else if (entry.isFile()) {
      localOut.push(relative(root, next).replaceAll("\\", "/"));
    }
  }
  if (dirCache !== undefined) {
    dirCache.set(dir, localOut);
  }
  for (const item of localOut) {
    out.push(item);
  }
};

const listRepoFiles = (
  repository: string,
  pattern: string,
  dirCache: Map<string, readonly string[]> | undefined,
  globCache: Map<string, readonly string[]> | undefined
): readonly string[] => {
  if (globCache !== undefined) {
    const hit = globCache.get(pattern);
    if (hit !== undefined) {
      return hit;
    }
  }
  const cleaned = pattern.replace(LEADING_DOT_SLASH_RE, "");
  if (!HAS_GLOB_RE.test(cleaned)) {
    const abs = insideRepo(repository, cleaned);
    if (!(abs && existsSync(abs))) {
      const empty: readonly string[] = [];
      if (globCache !== undefined) {
        globCache.set(pattern, empty);
      }
      return empty;
    }
    const out: string[] = [];
    walkFiles(repository, abs, out, dirCache);
    out.sort();
    if (globCache !== undefined) {
      globCache.set(pattern, out);
    }
    return out;
  }
  const parts = cleaned.split("/");
  const baseParts: string[] = [];
  for (const part of parts) {
    if (HAS_GLOB_RE.test(part)) {
      break;
    }
    baseParts.push(part);
  }
  const baseDir = baseParts.length > 0 ? baseParts.join("/") : ".";
  const absBase = insideRepo(repository, baseDir);
  if (!(absBase && existsSync(absBase))) {
    const empty: readonly string[] = [];
    if (globCache !== undefined) {
      globCache.set(pattern, empty);
    }
    return empty;
  }
  const all: string[] = [];
  walkFiles(repository, absBase, all, dirCache);
  const re = globToRegExp(cleaned);
  const matched = all.filter((p) => re.test(p)).sort();
  if (globCache !== undefined) {
    globCache.set(pattern, matched);
  }
  return matched;
};

const hasExportModifier = (node: Node): boolean =>
  canHaveModifiers(node) &&
  (getModifiers(node)?.some((m) => m.kind === SyntaxKind.ExportKeyword) ??
    false);

const collectBindingExportNames = (
  name: BindingName,
  out: Set<string>
): void => {
  if (isIdentifier(name)) {
    out.add(name.text);
    return;
  }
  for (const el of name.elements) {
    if (isBindingElement(el)) {
      collectBindingExportNames(el.name, out);
    }
  }
};

const collectExportDeclNames = (
  stmt: ExportDeclaration,
  names: Set<string>
): void => {
  const clause = stmt.exportClause;
  if (clause === undefined) {
    return;
  }
  if (isNamedExports(clause)) {
    for (const spec of clause.elements) {
      names.add(spec.name.text);
    }
  } else if (isNamespaceExport(clause)) {
    names.add(clause.name.text);
  }
};

const collectStmtExportNames = (stmt: Statement, names: Set<string>): void => {
  if (isExportDeclaration(stmt)) {
    collectExportDeclNames(stmt, names);
    return;
  }
  if (!hasExportModifier(stmt)) {
    return;
  }
  if (isVariableStatement(stmt)) {
    for (const decl of stmt.declarationList.declarations) {
      collectBindingExportNames(decl.name, names);
    }
    return;
  }
  if (
    (isFunctionDeclaration(stmt) ||
      isClassDeclaration(stmt) ||
      isInterfaceDeclaration(stmt) ||
      isTypeAliasDeclaration(stmt) ||
      isEnumDeclaration(stmt)) &&
    stmt.name !== undefined
  ) {
    names.add(stmt.name.text);
  }
};

const extractExportsFromSource = (source: string): string[] => {
  const sf = createSourceFile("module.ts", source, ScriptTarget.Latest, true);
  const names = new Set<string>();
  for (const stmt of sf.statements) {
    collectStmtExportNames(stmt, names);
  }
  return [...names].sort();
};

export const createCapabilityProbeEnv = (
  repository: string
): Record<string, unknown> => {
  const readCache = new Map<string, string | null>();
  const exportsCache = new Map<string, readonly string[]>();
  const jsonCache = new Map<string, unknown>();
  const dirWalkCache = new Map<string, readonly string[]>();
  const globResultCache = new Map<string, readonly string[]>();
  const readCached = (relPath: string) => {
    const cached = readCache.get(relPath);
    if (cached !== undefined) {
      return cached === null ? undefined : cached;
    }
    const abs = insideRepo(repository, relPath);
    if (!(abs && existsSync(abs)) || statSync(abs).isDirectory()) {
      readCache.set(relPath, null);
      return undefined;
    }
    const text = readFileSync(abs, "utf8");
    readCache.set(relPath, text);
    return text;
  };
  return {
    ...stdlib,
    "lion/special-form?": over([Schema.String], (name) =>
      (SPECIAL_FORM_NAMES as readonly string[]).includes(name)
    ),
    "repo/exports": overEffect([Schema.String], (relPath) => {
      const cached = exportsCache.get(relPath);
      if (cached !== undefined) {
        return Effect.succeed(cached);
      }
      const text = readCached(relPath);
      if (text === undefined) {
        return logicError(`repo/exports: file not found: ${relPath}`);
      }
      const parsed = extractExportsFromSource(text);
      exportsCache.set(relPath, parsed);
      return Effect.succeed(parsed);
    }),
    "repo/files": over([Schema.String], (pattern) =>
      listRepoFiles(repository, pattern, dirWalkCache, globResultCache)
    ),
    "repo/includes-normalized?": over(
      [Schema.String, Schema.String],
      (haystack, needle) =>
        normalizeSnippet(haystack).includes(normalizeSnippet(needle))
    ),
    "repo/includes-tokens?": over(
      [Schema.String, Schema.Array(Schema.String)],
      (haystack, tokens) => {
        let cursor = 0;
        for (const tok of tokens) {
          const at = haystack.indexOf(tok, cursor);
          if (at === -1) {
            return false;
          }
          cursor = at + tok.length;
        }
        return true;
      }
    ),
    "repo/json": overEffect([Schema.String], (relPath) => {
      if (jsonCache.has(relPath)) {
        return Effect.succeed(jsonCache.get(relPath));
      }
      const text = readCached(relPath);
      if (text === undefined) {
        return logicError(`repo/json: file not found: ${relPath}`);
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        jsonCache.set(relPath, parsed);
        return Effect.succeed(parsed);
      } catch (err) {
        return logicError(
          `repo/json: invalid JSON in ${relPath}: ${String(err)}`
        );
      }
    }),
    "repo/read": overEffect([Schema.String], (relPath) => {
      const text = readCached(relPath);
      if (text === undefined) {
        return logicError(`repo/read: file not found: ${relPath}`);
      }
      return Effect.succeed(text);
    }),
  };
};

const parseProbeEntry = (
  item: unknown,
  file: string
): ResearchCapabilityProbe | undefined => {
  if (!(item && typeof item === "object") || Array.isArray(item)) {
    return undefined;
  }
  const rec = item as Record<string, unknown>;
  return {
    feature: typeof rec.feature === "string" ? rec.feature : "",
    id: typeof rec.id === "string" ? rec.id : "",
    program: rec.program,
    run: typeof rec.run === "string" ? rec.run : file.slice(0, -".json".length),
  };
};

export const loadCapabilityProbeEntries = (
  repository: string
): readonly {
  readonly file: string;
  readonly probe: ResearchCapabilityProbe;
}[] => {
  const dir = join(repository, CAPABILITY_PROBES_DIR);
  if (!existsSync(dir)) {
    return [];
  }
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const out: {
    readonly file: string;
    readonly probe: ResearchCapabilityProbe;
  }[] = [];
  for (const file of files) {
    const rel = `${CAPABILITY_PROBES_DIR}/${file}`;
    const raw = JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown;
    if (!Array.isArray(raw)) {
      continue;
    }
    for (const item of raw) {
      const probe = parseProbeEntry(item, file);
      if (probe) {
        out.push({ file: rel, probe });
      }
    }
  }
  return out;
};

const trackDuplicate = (
  value: string,
  seen: Set<string>,
  dups: Set<string>
): void => {
  if (!value) {
    return;
  }
  if (seen.has(value)) {
    dups.add(value);
  }
  seen.add(value);
};

const runSingleProbe = async (
  file: string,
  probe: ResearchCapabilityProbe,
  env: Record<string, unknown>
): Promise<ResearchCapabilityProbeResult> => {
  if (!(probe.id && probe.feature) || probe.program === undefined) {
    return {
      error: "Probe must declare non-empty string id, feature, and program.",
      feature: probe.feature,
      file,
      has: null,
      id: probe.id,
      ok: false,
      run: probe.run,
    };
  }
  try {
    const value = await Effect.runPromise(
      run(probe.program as never, env, { database: new LogicDatabase() })
    );
    if (typeof value !== "boolean") {
      return {
        error: `Probe "${probe.id}" returned ${typeof value} instead of boolean.`,
        feature: probe.feature,
        file,
        has: null,
        id: probe.id,
        ok: false,
        run: probe.run,
      };
    }
    return {
      feature: probe.feature,
      file,
      has: value,
      id: probe.id,
      ok: true,
      run: probe.run,
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
      feature: probe.feature,
      file,
      has: null,
      id: probe.id,
      ok: false,
      run: probe.run,
    };
  }
};

export const evaluateLiveCapabilityProbes = async (
  repository: string
): Promise<LiveCapabilityProbeReport> => {
  const entries = loadCapabilityProbeEntries(repository);
  const env = createCapabilityProbeEnv(repository);
  const seenFeatures = new Set<string>();
  const duplicateFeatures = new Set<string>();
  const seenIds = new Set<string>();
  const duplicateIds = new Set<string>();
  const results: ResearchCapabilityProbeResult[] = [];
  for (const { file, probe } of entries) {
    trackDuplicate(probe.feature, seenFeatures, duplicateFeatures);
    trackDuplicate(probe.id, seenIds, duplicateIds);
    results.push(await runSingleProbe(file, probe, env));
  }
  const validCount = results.filter((r) => r.ok).length;
  return {
    duplicateFeatures: [...duplicateFeatures].sort(),
    duplicateIds: [...duplicateIds].sort(),
    failedCount: results.length - validCount,
    results,
    validCount,
  };
};

export const buildLiveProbesStepProgram = (
  report: LiveCapabilityProbeReport
): readonly unknown[] => {
  const facts = report.results
    .filter((r) => r.ok && typeof r.has === "boolean")
    .map((r) => [
      "live_lion_has",
      ["quote", r.feature],
      r.has,
      ["quote", r.id],
    ]);
  return facts.length > 0 ? ["begin", ["fact", ...facts]] : ["begin", true];
};
