/**
 * Verified RFC 6902 suggestFixes autofix engine enforcing dry-run patching, pre/post analyze + lint (lion check) verification, and kernel-proved decideAutofixApplyAction gating before mutating Lion JSON programs.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import {
  type AutoFix,
  applyJsonPatches,
  type JsonPatchOp,
  suggestFixes,
} from "@lionlang/core/analysis/autofix";
import { lint } from "@lionlang/core/analysis/lint";
import { stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Effect } from "effect";
import { cleanGitEnv } from "./git-env.ts";
import {
  computeAutofixIssueDelta,
  decideAutofixApplyAction,
} from "./profiler-autofix-kernel.ts";

export interface LionAutofixProgramOptions {
  readonly declared?: readonly string[] | undefined;
  readonly dryRun?: boolean | undefined;
  readonly environment?: Readonly<Record<string, unknown>> | undefined;
}

export interface LionAutofixProgramResult {
  readonly action: "apply" | "dry_run" | "noop" | "reject";
  readonly fixes: readonly AutoFix[];
  readonly patched: unknown;
  readonly patches: readonly JsonPatchOp[];
  readonly postCheckOk: boolean;
  readonly postIssueCount: number;
  readonly preCheckOk: boolean;
  readonly preIssueCount: number;
}

export interface LionAutofixFileOptions {
  readonly declared?: readonly string[] | undefined;
  readonly dryRun?: boolean | undefined;
  readonly write?: boolean | undefined;
}

export interface LionAutofixFileResult {
  readonly action: "apply" | "dry_run" | "noop" | "reject" | "skipped";
  readonly file: string;
  readonly patchCount: number;
  readonly postIssueCount: number;
  readonly preIssueCount: number;
  readonly reason?: string | undefined;
  readonly wrote: boolean;
}

export interface LionAutofixBatchSummary {
  readonly appliedCount: number;
  readonly dryRun: boolean;
  readonly dryRunCount: number;
  readonly files: readonly LionAutofixFileResult[];
  readonly ok: boolean;
  readonly rejectedCount: number;
  readonly scannedCount: number;
  readonly totalPatches: number;
}

const LION_PROGRAM_HEADS: ReadonlySet<string> = new Set([
  "begin",
  "query",
  "find",
  "relation",
  "rule",
  "fact",
  "invariant",
  "define",
  "cond",
  "and",
  "or",
  "not",
  "assuming",
  "snapshot",
  "why",
  "lambda",
  "let",
  "exists",
]);

/** Returns true iff parsed JSON is a Lion S-expression array rather than a JSON object manifest or plain data array. */
export const isLionProgramArray = (value: unknown): boolean => {
  if (!Array.isArray(value) || value.length === 0) {
    return false;
  }
  const head = value[0];
  if (typeof head !== "string") {
    return false;
  }
  return LION_PROGRAM_HEADS.has(head) || head.includes("/");
};

/** Runs Lion static analyze + lint (lion check) over a candidate program and counts total diagnostics and warnings. */
export const countLionCheckIssues = (
  program: unknown,
  declared: readonly string[],
  environment: Readonly<Record<string, unknown>>
): { readonly issueCount: number; readonly ok: boolean } => {
  try {
    const tree = analyze(program as LionExpressionType, environment);
    const nodes = flattenAnalysis(tree);
    const analysisCount = nodes.filter(
      (n) => n.diagnostic !== undefined || n.warning !== undefined
    ).length;
    const lints = Effect.runSync(lint(program, declared));
    return { issueCount: analysisCount + lints.length, ok: true };
  } catch (_checkErr) {
    _checkErr;
    return { issueCount: 1, ok: false };
  }
};

/** Runs RFC 6902 suggestFixes, dry-run applies patches in memory, re-verifies with lion check (analyze + lint), and gates application via kernel-proved decideAutofixApplyAction. */
export const remediateLionProgram = (
  program: unknown,
  options: LionAutofixProgramOptions = {}
): LionAutofixProgramResult => {
  const declared = options.declared ?? [];
  const env = options.environment ?? stdlib;
  const dryRun = options.dryRun === true;
  const pre = countLionCheckIssues(program, declared, env);
  const fixes = Effect.runSync(
    suggestFixes(program, { declared, environment: env })
  );
  const patches = fixes.flatMap((f) => f.patch);
  if (patches.length === 0) {
    return {
      action: "noop",
      fixes,
      patches,
      patched: program,
      postCheckOk: pre.ok,
      postIssueCount: pre.issueCount,
      preCheckOk: pre.ok,
      preIssueCount: pre.issueCount,
    };
  }
  let patched: unknown = program;
  let patchApplied = true;
  try {
    patched = applyJsonPatches(program, patches);
  } catch (_patchErr) {
    _patchErr;
    patchApplied = false;
  }
  const post = patchApplied
    ? countLionCheckIssues(patched, declared, env)
    : { issueCount: pre.issueCount + 1, ok: false };
  const delta = computeAutofixIssueDelta(pre.issueCount, post.issueCount);
  const action = decideAutofixApplyAction(
    patches.length,
    dryRun,
    pre.ok,
    patchApplied && post.ok,
    delta
  );
  return {
    action,
    fixes,
    patches,
    patched,
    postCheckOk: patchApplied && post.ok,
    postIssueCount: post.issueCount,
    preCheckOk: pre.ok,
    preIssueCount: pre.issueCount,
  };
};

/** Runs verified RFC 6902 suggestFixes autofix on one JSON file, skipping non-Lion JSON manifests and only writing when kernel-proved decideAutofixApplyAction returns apply. */
export const remediateLionJsonFile = (
  repoRoot: string,
  relPath: string,
  options: LionAutofixFileOptions = {}
): LionAutofixFileResult => {
  const absPath = join(repoRoot, relPath);
  if (!existsSync(absPath)) {
    return {
      action: "skipped",
      file: relPath,
      patchCount: 0,
      postIssueCount: 0,
      preIssueCount: 0,
      reason: "missing",
      wrote: false,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(absPath, "utf8"));
  } catch (_parseErr) {
    _parseErr;
    return {
      action: "skipped",
      file: relPath,
      patchCount: 0,
      postIssueCount: 0,
      preIssueCount: 0,
      reason: "invalid-json",
      wrote: false,
    };
  }
  if (!isLionProgramArray(parsed)) {
    return {
      action: "skipped",
      file: relPath,
      patchCount: 0,
      postIssueCount: 0,
      preIssueCount: 0,
      reason: "not-lion-program-array",
      wrote: false,
    };
  }
  const res = remediateLionProgram(parsed, {
    declared: options.declared,
    dryRun: options.dryRun,
  });
  const shouldWrite = res.action === "apply" && options.write !== false;
  if (shouldWrite) {
    writeFileSync(absPath, `${JSON.stringify(res.patched, null, 2)}\n`, "utf8");
  }
  return {
    action: res.action,
    file: relPath,
    patchCount: res.patches.length,
    postIssueCount: res.postIssueCount,
    preIssueCount: res.preIssueCount,
    wrote: shouldWrite,
  };
};

/** Collects modified or untracked JSON file paths in repoRoot eligible for RFC 6902 suggestFixes inspection. */
export const collectChangedLionJsonFiles = (
  repoRoot: string
): readonly string[] => {
  const res = spawnSync("git", ["status", "--porcelain"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    return [];
  }
  const seen = new Set<string>();
  for (const line of (res.stdout ?? "").split("\n")) {
    const rel = line.slice(3).trim();
    if (
      rel.endsWith(".json") &&
      !rel.endsWith(".building.json") &&
      !rel.startsWith("node_modules/") &&
      !rel.startsWith(".cache/")
    ) {
      seen.add(rel);
    }
  }
  return Array.from(seen).sort();
};

/** Runs verified RFC 6902 suggestFixes remediation across a batch of repository JSON files and returns an aggregated batch summary. */
export const remediateLionJsonFiles = (
  repoRoot: string,
  files: readonly string[],
  options: LionAutofixFileOptions = {}
): LionAutofixBatchSummary => {
  const dryRun = options.dryRun === true;
  const results = [] as LionAutofixFileResult[];
  let appliedCount = 0;
  let dryRunCount = 0;
  let rejectedCount = 0;
  let totalPatches = 0;
  for (const file of files) {
    const item = remediateLionJsonFile(repoRoot, file, options);
    results.push(item);
    totalPatches += item.patchCount;
    if (item.action === "apply") {
      appliedCount += 1;
    }
    if (item.action === "dry_run") {
      dryRunCount += 1;
    }
    if (item.action === "reject") {
      rejectedCount += 1;
    }
  }
  return {
    appliedCount,
    dryRun,
    dryRunCount,
    files: results,
    ok: rejectedCount === 0,
    rejectedCount,
    scannedCount: results.length,
    totalPatches,
  };
};

/** Formats a LionAutofixBatchSummary into a concise human-readable report. */
export const formatAutofixSummary = (
  summary: LionAutofixBatchSummary
): string => {
  const header = `Lion RFC 6902 suggestFixes (${summary.dryRun ? "dry-run" : "verified-apply"}): scanned=${summary.scannedCount} applied=${summary.appliedCount} dryRun=${summary.dryRunCount} rejected=${summary.rejectedCount} patches=${summary.totalPatches}`;
  const lines = [header] as string[];
  for (const item of summary.files) {
    if (item.action !== "skipped" && item.action !== "noop") {
      lines.push(
        `  [${item.action}] ${item.file}: patches=${item.patchCount} issues=${item.preIssueCount}->${item.postIssueCount}`
      );
    }
  }
  return `${lines.join("\n")}\n`;
};
