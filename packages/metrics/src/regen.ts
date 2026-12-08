// Generated from specs/metrics/regen.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Discovers generated artifact paths from policy/generated-artifacts.json and regenerates repository outputs in canonical order.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] extractFailureDiagnostic extracts failing ✗ lines and indented witnesses while omitting trailing informational • lines (proved: true, proof/valid?: true)
 * - [prove] extractFailureDiagnostic caps per-block witnesses at 2 so subsequent ✗ lines remain visible (proved: true, proof/valid?: true)
 * - [prove] extractFailureDiagnostic falls back to trailing slice without ✗ lines and formatRegenFailedReason prefixes regen-failed: (proved: true, proof/valid?: true)
 * - [prove] isCapabilityAtlasTriggerPath matches spec, manifest, invariant, CLI, core/ui, catalog, and atlas paths while rejecting unrelated files (proved: true, proof/valid?: true)
 * - [prove] shouldRunBatchRegen triggers single-batch regen in Lion repos when spec counts or atlas inputs change, and stays false outside Lion repos or on unrelated single-batch diffs (proved: true, proof/valid?: true)
 * - [prove] buildSelectiveBatchRegenCmd skips history write and docs rebuild for pure spec/code batches while preserving full regen on generated conflicts (proved: true, proof/valid?: true)
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GENERATED_PREFIXES, HISTORY_OUTPUT_FILES, STATIC_GENERATED_FILES } from "./generated-paths.ts";
import { gitEnvForCwd } from "./git-env.ts";
import { findSemanticMergeRule, FRICTION_LEDGER_PATH, isFrictionLedgerPath, mergeFrictionJson, mergeMessageRulesJson, mergePolicyInvariantsJson, MESSAGE_RULES_PATH, POLICY_INVARIANTS_PATH, type SemanticMergeResult } from "./merge-driver.ts";
import { listSpecFilesRecursive, SPEC_TARGETS_MANIFEST_FILE } from "./spec-manifest.ts";

const SPEC_TARGET_RE = /"target"\s*:\s*"([^"]+)"/;

export const extractSpecTarget = (raw: string): string | undefined => {
  try {
    {
      const parsed = JSON.parse(raw) as { readonly target?: unknown };
      if (((typeof parsed.target) === "string") && (parsed.target.length > 0)) {
        {
          return parsed.target;
        }
      }
    }
  } catch (_err) {
    {
      const match = SPEC_TARGET_RE.exec(raw);
      if ((match !== null) && (match[1] !== undefined) && (match[1].length > 0)) {
        {
          return match[1];
        }
      }
    }
  }
  return undefined;
};

export const generatedPathsOf = (root: string): ReadonlySet<string> => {
  const out = new Set<string>(STATIC_GENERATED_FILES);
  out.add(SPEC_TARGETS_MANIFEST_FILE);
  for (const absPath of listSpecFilesRecursive(root)) {
    {
      const target = extractSpecTarget(readFileSync(absPath, "utf8"));
      if (target !== undefined) {
        {
          out.add(target);
        }
      }
    }
  }
  return out;
};

export const isGeneratedPath = (path: string, generatedTargets: ReadonlySet<string>): boolean =>
  generatedTargets.has(path) || GENERATED_PREFIXES.some(((prefix) => path.startsWith(prefix)));

export const classifyConflicts = (conflictedFiles: readonly string[], generatedTargets: ReadonlySet<string>): {
  readonly generated: readonly string[];
  readonly handwritten: readonly string[];
} => {
  const generated = [] as string[];
  const handwritten = [] as string[];
  for (const file of conflictedFiles) {
    {
      if (isGeneratedPath(file, generatedTargets)) {
        {
          generated.push(file);
        }
      } else {
        {
          handwritten.push(file);
        }
      }
    }
  }
  return { generated, handwritten };
};

export const snapshotFileHashes = (root: string, files: readonly string[] = HISTORY_OUTPUT_FILES): ReadonlyMap<string, string> => {
  const hashes = new Map<string, string>();
  for (const file of files) {
    {
      const full = join(root, file);
      if (!(existsSync(full))) {
        {
          hashes.set(file, "");
          continue;
        }
      }
      const digest = ((createHash("sha256")).update(readFileSync(full))).digest("hex");
      hashes.set(file, digest);
    }
  }
  return hashes;
};

export const shouldRetryHistoryWrite = (beforeHashes: ReadonlyMap<string, string>, afterHashes: ReadonlyMap<string, string>, exitCode: number): boolean => {
  if (exitCode === 0) {
    {
      return false;
    }
  }
  const keys = new Set([...(beforeHashes.keys()), ...(afterHashes.keys())]);
  for (const key of keys) {
    {
      if (beforeHashes.get(key) !== afterHashes.get(key)) {
        {
          return true;
        }
      }
    }
  }
  return false;
};

const readGitStage = (repoRoot: string, spec: string, env?: NodeJS.ProcessEnv): string | undefined => {
  const res = spawnSync("git", ["show", spec], { "cwd": repoRoot, "encoding": "utf8", "env": (env === undefined ? gitEnvForCwd(repoRoot) : env) });
  return res.status === 0 ? res.stdout : undefined;
};

export const resolveSemanticStageConflictInRepo = (repoRoot: string, filePath: string, mergeFn: (
    baseText: string | undefined,
    oursText: string,
    theirsText: string
  ) => SemanticMergeResult, env?: NodeJS.ProcessEnv): { readonly error?: string; readonly resolved: boolean } => {
  const effectiveEnv = env === undefined ? gitEnvForCwd(repoRoot) : env;
  const base = readGitStage(repoRoot, `:1:${filePath}`, effectiveEnv);
  const ours = readGitStage(repoRoot, `:2:${filePath}`, effectiveEnv);
  const theirs = readGitStage(repoRoot, `:3:${filePath}`, effectiveEnv);
  if ((ours === undefined) || (theirs === undefined)) {
    {
      return { "error": `Missing :2: or :3: git stage for ${filePath}.`, "resolved": false };
    }
  }
  const result = mergeFn(base, ours, theirs);
  if (!(result.ok)) {
    {
      return { "error": result.reason, "resolved": false };
    }
  }
  writeFileSync(join(repoRoot, filePath), result.merged, "utf8");
  const staged = spawnSync("git", ["add", filePath], { "cwd": repoRoot, "env": effectiveEnv, "stdio": "inherit" });
  return staged.status === 0 ? { "resolved": true } : { "error": `git add ${filePath} failed.`, "resolved": false };
};

export const resolveFrictionConflictInRepo = (repoRoot: string, mergeFn: typeof mergeFrictionJson = mergeFrictionJson, env?: NodeJS.ProcessEnv, ledgerPath: string = FRICTION_LEDGER_PATH): { readonly error?: string; readonly resolved: boolean } =>
  resolveSemanticStageConflictInRepo(repoRoot, ledgerPath, mergeFn, env);

export const resolveMessageRulesConflictInRepo = (repoRoot: string, mergeFn: typeof mergeMessageRulesJson = mergeMessageRulesJson, env?: NodeJS.ProcessEnv, rulesPath: string = MESSAGE_RULES_PATH): { readonly error?: string; readonly resolved: boolean } =>
  resolveSemanticStageConflictInRepo(repoRoot, rulesPath, mergeFn, env);

export const resolvePolicyInvariantsConflictInRepo = (repoRoot: string, mergeFn: typeof mergePolicyInvariantsJson = mergePolicyInvariantsJson, env?: NodeJS.ProcessEnv, invariantsPath: string = POLICY_INVARIANTS_PATH): { readonly error?: string; readonly resolved: boolean } =>
  resolveSemanticStageConflictInRepo(repoRoot, invariantsPath, mergeFn, env);

export const resolveFrictionConflictsInRepo = (repoRoot: string, conflicted: readonly string[], mergeFn: typeof mergeFrictionJson = mergeFrictionJson, env?: NodeJS.ProcessEnv): {
  readonly failed: readonly { readonly error: string; readonly path: string }[];
  readonly remaining: readonly string[];
  readonly resolved: readonly string[];
} => {
  const resolved = [] as string[];
  const failed = [] as { readonly error: string; readonly path: string }[];
  const resolvedSet = new Set<string>();
  for (const file of conflicted) {
    {
      const rule = findSemanticMergeRule(file);
      if (rule === undefined) {
        {
          continue;
        }
      }
      const effectiveMerge = isFrictionLedgerPath(file) ? mergeFn : rule.merge;
      const outcome = resolveSemanticStageConflictInRepo(repoRoot, file, effectiveMerge, env);
      if (outcome.resolved) {
        {
          resolved.push(file);
          resolvedSet.add(file);
        }
      } else {
        {
          failed.push({ "error": (outcome.error ?? "unknown error"), "path": file });
        }
      }
    }
  }
  return { failed, "remaining": conflicted.filter(((file) => !(resolvedSet.has(file)))), resolved };
};

/** Extracts failing ✗ lines (plus up to 2 indented witness lines per ✗ block) from regen/validation output so trailing informational • lines never bury the root failure; falls back to the trailing maxChars slice when no ✗ lines appear. */
export const extractFailureDiagnostic = (output: string, maxChars = 400): string => {
  const limit = maxChars > 0 ? maxChars : 0;
  const lines = (output).split("\n");
  const scanned = (lines).reduce(((acc, raw) => {
  const noCr = (raw).endsWith("\r") ? (raw).slice(0, ((raw).length - 1)) : raw;
  const trimmed = (noCr).trim();
  const hasText = (trimmed).length > 0;
  const lineIndent = hasText ? (noCr).indexOf(trimmed) : 0;
  const picked = (acc).picked;
  const inFailure = (acc).inFailure;
  const failIndent = (acc).indent;
  const details = (acc).details;
  const isFailLine = (trimmed).startsWith("✗");
  const isDetailLine = inFailure && hasText && (lineIndent > failIndent) && !((trimmed).startsWith("•")) && !((trimmed).startsWith("✓"));
  if (isFailLine) {
    return { "details": 0, "inFailure": true, "indent": lineIndent, "picked": ((picked).length > 0 ? `${picked}${"\n"}${trimmed}` : trimmed) };
  }
  if (isDetailLine && (details < 2)) {
    const detailText = (noCr).slice(0, (lineIndent + (trimmed).length));
    return { "details": (details + 1), "inFailure": true, "indent": failIndent, "picked": `${picked}${"\n"}${detailText}` };
  }
  if (isDetailLine) {
    return { details, "inFailure": true, "indent": failIndent, picked };
  }
  return { "details": 0, "inFailure": false, "indent": 0, picked };
}), { "details": 0, "inFailure": false, "indent": 0, "picked": "" });
  const extracted = (scanned).picked;
  const outLen = (output).length;
  const fallbackStart = outLen > limit ? (outLen - limit) : 0;
  if ((extracted).length > 0) {
    return (extracted).slice(0, limit);
  }
  return (output).slice(fallbackStart, outLen);
};

/** Formats a regen-failed merge-queue rejection reason, prioritizing failing ✗ lines over trailing informational lines. */
export const formatRegenFailedReason = (output: string, maxChars = 400): string =>
  `${"regen-failed:"}${extractFailureDiagnostic(output, maxChars)}`;

/** Returns true when a changed repository path can alter live Capability Atlas counts or rendered artifacts (packages/examples/capability-atlas.json and docs/artifacts/capability-atlas.html). */
export const isCapabilityAtlasTriggerPath = (path: string): boolean =>
  ((path).startsWith("specs/") && (path).endsWith(".lion.json")) || (path === "policy/spec-targets.json") || ((path).startsWith("policy/invariants/") && (path).endsWith(".json")) || (path === "packages/cli/src/index.ts") || ((path).startsWith("packages/core/src/") && (path).endsWith(".ts")) || ((path).startsWith("packages/ui/src/") && (path).endsWith(".ts")) || (path === "packages/site-runtime/src/site-catalog.ts") || (path === "packages/examples/capability-atlas.json") || (path === "docs/artifacts/capability-atlas.html");

/** Returns true when default single-batch merge-queue regen should run in a Lion repository: whenever generated conflicts were resolved, batchSize > 1, or any merged diff path can change Capability Atlas spec/theorem/inventory counts. */
export const shouldRunBatchRegen = (isLionRepo: boolean, needsGeneratedRegen: boolean, batchSize: number, changedPaths: readonly string[]): boolean =>
  isLionRepo && (needsGeneratedRegen || (batchSize > 1) || (changedPaths).some(((p) => isCapabilityAtlasTriggerPath(p))));

/** Builds the minimal path-aware batch regen command so code-and-tests merges skip 3-minute history write and docs rebuilds whenever history/notes/ and docs-model/ were untouched. */
export const buildSelectiveBatchRegenCmd = (needsGeneratedRegen: boolean, changedPaths: readonly string[]): string => {
  const needExtract = needsGeneratedRegen || (changedPaths).some(((p) => (p).startsWith("specs/")));
  const noPaths = (changedPaths).length === 0;
  const needDocs = (needsGeneratedRegen && noPaths) || (changedPaths).some(((p) => (p).startsWith("docs-model/") || (p).startsWith("docs/") || (p).startsWith("guidelines/") || (p === "AGENTS.md") || (p === "CLAUDE.md")));
  const needAtlas = needsGeneratedRegen || (changedPaths).some(((p) => isCapabilityAtlasTriggerPath(p)));
  const needHistory = (needsGeneratedRegen && noPaths) || (changedPaths).some(((p) => (p).startsWith("history/notes/") || (p === "CHANGELOG.md") || (p === "DECISIONS.md") || (p === "docs/changelog.html")));
  const steps = [...((needExtract ? ["bun run extract --changed"] : [])), ...([...((needDocs ? ["bun run docs"] : [])), ...([...((needAtlas ? ["bun run --cwd packages/site-runtime artifacts"] : [])), ...((needHistory ? ["bun run history write"] : []))])])];
  if ((steps).length === 0) {
    return "";
  }
  return (steps).join(" && ");
};

export const resolveSemanticUnionConflictInRepo = resolveSemanticStageConflictInRepo;
