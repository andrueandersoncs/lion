/**
 * Live executable capability probe runner for `research/probes/capabilities/*.json`.
 *
 * Unlike frozen archival quotes in `research/sources/*.txt` (which record what
 * external papers or systems said on a past date), present-tense claims about
 * Lion itself (`{"lion": feature, "has": true/false}`) are evaluated live at
 * `HEAD` using deterministic, offline Lion programs over `@lionlang/core` plus
 * read-only `repo/*` repository inspection primitives (matching the exact DSL
 * of `history/research/probes/*.json`, without `repo/run` shell execution).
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

export const CAPABILITY_PROBES_DIR = "research/probes/capabilities";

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

const SKIPPED_DIRS = new Set([".claude", ".git", "node_modules", "dist"]);
const WHITESPACE_RUN_RE = /\s+/g;
const SPACE_BEFORE_PUNCT_RE = /\s+([()[\]{},;:.])/g;
const SPACE_AFTER_PUNCT_RE = /([()[\]{},;:.])\s+/g;
const EXPORT_DECL_RE =
  /\bexport\s+(?:declare\s+)?(?:async\s+)?(?:const|let|var|function|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
const EXPORT_BRACE_RE = /\bexport\s+(?:type\s+)?\{([^}]+)\}/g;
const AS_ALIAS_RE = /\s+as\s+/;
const TYPE_PREFIX_RE = /^type\s+/;
const LEADING_DOT_SLASH_RE = /^\.\//;
const HAS_GLOB_RE = /[*?]/;
const REGEX_ESCAPE_RE = /[.+^${}()|[\]\\]/g;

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

const globToRegExp = (pattern: string): RegExp => {
  let out = "^";
  let i = 0;
  while (i < pattern.length) {
    if (pattern[i] === "*" && pattern[i + 1] === "*") {
      if (pattern[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 3;
      } else {
        out += ".*";
        i += 2;
      }
      continue;
    }
    if (pattern[i] === "*") {
      out += "[^/]*";
      i += 1;
      continue;
    }
    if (pattern[i] === "?") {
      out += "[^/]";
      i += 1;
      continue;
    }
    out += (pattern[i] ?? "").replace(REGEX_ESCAPE_RE, "\\$&");
    i += 1;
  }
  return new RegExp(`${out}$`);
};

const walkFiles = (root: string, dir: string, out: string[]): void => {
  if (!existsSync(dir)) {
    return;
  }
  const st = statSync(dir);
  if (st.isFile()) {
    out.push(relative(root, dir).replaceAll("\\", "/"));
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) {
      continue;
    }
    const next = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(root, next, out);
    } else if (entry.isFile()) {
      out.push(relative(root, next).replaceAll("\\", "/"));
    }
  }
};

const listRepoFiles = (repository: string, pattern: string): string[] => {
  const cleaned = pattern.replace(LEADING_DOT_SLASH_RE, "");
  if (!HAS_GLOB_RE.test(cleaned)) {
    const abs = insideRepo(repository, cleaned);
    if (!(abs && existsSync(abs))) {
      return [];
    }
    const out: string[] = [];
    walkFiles(repository, abs, out);
    return out.sort();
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
    return [];
  }
  const all: string[] = [];
  walkFiles(repository, absBase, all);
  const re = globToRegExp(cleaned);
  return all.filter((p) => re.test(p)).sort();
};

const extractExportsFromSource = (source: string): string[] => {
  const names = new Set<string>();
  for (const match of source.matchAll(EXPORT_DECL_RE)) {
    if (match[1]) {
      names.add(match[1]);
    }
  }
  for (const match of source.matchAll(EXPORT_BRACE_RE)) {
    const body = match[1] ?? "";
    for (const part of body.split(",")) {
      const cleaned = part.trim().replace(TYPE_PREFIX_RE, "");
      if (!cleaned) {
        continue;
      }
      const pieces = cleaned.split(AS_ALIAS_RE);
      const exported = (pieces[1] ?? pieces[0] ?? "").trim();
      if (exported) {
        names.add(exported);
      }
    }
  }
  return [...names].sort();
};

/**
 * Creates the offline, read-only Lion environment for evaluating capability
 * probes against `repository` (no shell commands or network access).
 */
export const createCapabilityProbeEnv = (
  repository: string
): Record<string, unknown> => {
  const readCache = new Map<string, string>();
  const readCached = (relPath: string): string | undefined => {
    const cached = readCache.get(relPath);
    if (cached !== undefined) {
      return cached;
    }
    const abs = insideRepo(repository, relPath);
    if (!(abs && existsSync(abs)) || statSync(abs).isDirectory()) {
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
      const text = readCached(relPath);
      if (text === undefined) {
        return logicError(`repo/exports: file not found: ${relPath}`);
      }
      return Effect.succeed(extractExportsFromSource(text));
    }),
    "repo/files": over([Schema.String], (pattern) =>
      listRepoFiles(repository, pattern)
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
      const text = readCached(relPath);
      if (text === undefined) {
        return logicError(`repo/json: file not found: ${relPath}`);
      }
      try {
        return Effect.succeed(JSON.parse(text) as unknown);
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

/** Discovers and parses all capability probe files in `research/probes/capabilities/*.json`. */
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

/**
 * Runs every declared research capability probe against `repository` at HEAD.
 * Each probe executes in a fresh in-memory `LogicDatabase` and must return a
 * strict boolean (`true` or `false`).
 */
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

/** Builds a Lion `["begin", ["fact", ...]]` program asserting all valid `live_lion_has` results. */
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
