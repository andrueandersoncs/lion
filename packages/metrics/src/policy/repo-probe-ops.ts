/**
 * Modular policy extension enforcing parity between canonical `REPO_FILE_OPS` /
 * `REPO_PATH_OPS` in `packages/history/src/repo.ts` and every static probe-op
 * consumer (`packages/history/src/cache.ts`, `packages/metrics/src/at-risk.ts`,
 * `packages/site-runtime/src/doc-probes.ts`).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REPO_SRC_PATH = "packages/history/src/repo.ts";
const CACHE_SRC_PATH = "packages/history/src/cache.ts";
const AT_RISK_SRC_PATH = "packages/metrics/src/at-risk.ts";
const DOC_PROBES_SRC_PATH = "packages/site-runtime/src/doc-probes.ts";

const STRING_LITERAL_RE = /"([^"]+)"/g;
const CACHE_IMPORT_RE =
  /import\s*\{[^}]*\bREPO_(?:FILE|PATH)_OPS\b[^}]*\}\s*from\s*["']\.\/repo\.ts["']/;
const CACHE_SET_RE =
  /new\s+Set(?:<[^>]+>)?\s*\(\s*(?:REPO_FILE_OPS|REPO_PATH_OPS\.filter\()/;
const PATH_SPREADS_FILE_OPS_RE =
  /\bREPO_PATH_OPS\s*=\s*\[[^\]]*\.\.\.REPO_FILE_OPS/;

/**
 * Extracts quoted string literals declared inside `const <name> = [...]`
 * (or `new Set([...])`) in a TypeScript source file.
 */
export const extractConstStringArray = (
  source: string,
  constName: string
): readonly string[] => {
  const declRe = new RegExp(
    `\\b(?:export\\s+)?const\\s+${constName}\\s*=\\s*(?:new\\s+Set(?:<[^>]+>)?\\s*\\(\\s*)?\\[([\\s\\S]*?)\\]`
  );
  const match = declRe.exec(source);
  if (match?.[1] === undefined) {
    return [];
  }
  const values: string[] = [];
  for (const item of match[1].matchAll(STRING_LITERAL_RE)) {
    const val = item[1];
    if (val !== undefined) {
      values.push(val);
    }
  }
  return [...new Set(values)].sort();
};

const readIfPresent = (
  repoRoot: string,
  relPath: string
): string | undefined => {
  const full = join(repoRoot, relPath);
  return existsSync(full) ? readFileSync(full, "utf8") : undefined;
};

const extractCanonicalOps = (
  repoSource: string
): {
  readonly fileOps: readonly string[];
  readonly pathOps: readonly string[];
} => {
  const fileOps = extractConstStringArray(repoSource, "REPO_FILE_OPS");
  const pathLiterals = extractConstStringArray(repoSource, "REPO_PATH_OPS");
  const spreadsFileOps = PATH_SPREADS_FILE_OPS_RE.test(repoSource);
  const pathOps = [
    ...new Set([...(spreadsFileOps ? fileOps : []), ...pathLiterals]),
  ].sort();
  return { fileOps, pathOps };
};

const extractCacheOps = (
  cacheSource: string,
  canonicalFileOps: readonly string[]
): readonly string[] => {
  if (CACHE_IMPORT_RE.test(cacheSource) && CACHE_SET_RE.test(cacheSource)) {
    return canonicalFileOps;
  }
  return extractConstStringArray(cacheSource, "READ_OPS");
};

/** Collects `canonical_repo_probe_op`, `repo_probe_op_consumer`, and `consumer_repo_probe_op` atoms. */
export const collectRepoProbeOpAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const repoSource = readIfPresent(repoRoot, REPO_SRC_PATH);
  if (repoSource === undefined) {
    return [];
  }
  const { fileOps, pathOps } = extractCanonicalOps(repoSource);
  if (fileOps.length === 0 && pathOps.length === 0) {
    return [];
  }

  const atoms: unknown[] = [];
  for (const op of fileOps) {
    atoms.push(["canonical_repo_probe_op", ["quote", "file"], ["quote", op]]);
  }
  for (const op of pathOps) {
    atoms.push(["canonical_repo_probe_op", ["quote", "path"], ["quote", op]]);
  }

  const addConsumer = (
    consumer: string,
    kind: "file" | "path",
    ops: readonly string[]
  ): void => {
    atoms.push([
      "repo_probe_op_consumer",
      ["quote", consumer],
      ["quote", kind],
    ]);
    for (const op of ops) {
      atoms.push([
        "consumer_repo_probe_op",
        ["quote", consumer],
        ["quote", kind],
        ["quote", op],
      ]);
    }
  };

  const cacheSource = readIfPresent(repoRoot, CACHE_SRC_PATH);
  if (cacheSource !== undefined) {
    addConsumer(CACHE_SRC_PATH, "file", extractCacheOps(cacheSource, fileOps));
  }

  const atRiskSource = readIfPresent(repoRoot, AT_RISK_SRC_PATH);
  if (atRiskSource !== undefined) {
    const ops = extractConstStringArray(atRiskSource, "AT_RISK_READ_OPS");
    addConsumer(
      AT_RISK_SRC_PATH,
      "path",
      ops.length > 0 ? ops : extractConstStringArray(atRiskSource, "READS")
    );
  }

  const docProbesSource = readIfPresent(repoRoot, DOC_PROBES_SRC_PATH);
  if (docProbesSource !== undefined) {
    const ops = extractConstStringArray(docProbesSource, "DOC_PROBE_FILE_OPS");
    addConsumer(
      DOC_PROBES_SRC_PATH,
      "file",
      ops.length > 0
        ? ops
        : extractConstStringArray(docProbesSource, "REPO_FILE_CALLS")
    );
  }

  return atoms;
};

export const repoProbeOpsParityExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectRepoProbeOpAtoms(repoRoot),
  formatHint: (violation: PolicyViolationHintInput): string | undefined =>
    violation.kind === "repo-probe-op-drift"
      ? `add ${violation.detail} to ${violation.subject} (or import REPO_FILE_OPS / REPO_PATH_OPS from packages/history/src/repo.ts) so all probe consumers stay in parity`
      : undefined,
  name: "repo-probe-ops-parity",
};
