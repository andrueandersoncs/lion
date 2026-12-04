// Generated from specs/metrics/git-hook-changeset.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Commit-state-aware git hook changeset and feat-requires-docs policy evaluator supporting fresh commits, git commit --amend (diffing index against HEAD^), root commits, and merge commits.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { cleanGitEnv } from "./git-env.ts";

export interface CommitSourceMode {
  readonly isAmend: boolean;
  readonly isMerge: boolean;
  readonly source: string;
}

export interface HookFileClassification {
  readonly docsModelFiles: readonly string[];
  readonly runtimeFiles: readonly string[];
}

export interface FeatDocsPolicyInput {
  readonly effectiveFiles: readonly string[];
  readonly firstLine: string;
  readonly isMerge: boolean;
}

export interface FeatDocsPolicyResult {
  readonly ok: boolean;
  readonly reason: string;
  readonly runtimeFiles: readonly string[];
}

export const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export const COMMIT_SOURCE_STATE_FILE = "lion-commit-source";

const FEAT_COMMIT_RE = /^feat(?:\([^)]+\))?!?:/;

const RUNTIME_FILE_RE = /^(?:packages\/(?:core|cli)\/src\/|specs\/.*\.lion\.json$)/;

const TEST_FILE_RE = /(?:\.test\.ts|\/tests\/)/;

const DOCS_MODEL_RE = /^docs-model\/.*\.json$/;

/** Encodes git prepare-commit-msg ($2 source, $3 sha) into a canonical commit-mode token (amend, merge, or normal). */
export const encodePrepareCommitSource = (source: string | undefined, sha: string | undefined): string => {
  if ((source === "commit") && (sha === "HEAD")) {
    return "amend";
  }
  if (source === "merge") {
    return "merge";
  }
  return "normal";
};

/** Parses a recorded commit-source marker into structured amend/merge booleans. */
export const parseCommitSource = (raw: string): CommitSourceMode => {
  const trimmed = raw.trim();
  return { "isAmend": ((trimmed === "amend") || (trimmed === "commit:HEAD")), "isMerge": (trimmed === "merge"), "source": (trimmed.length > 0 ? trimmed : "normal") };
};

/** Returns true when the first line of a commit message is a conventional feat commit. */
export const isFeatCommitMessage = (firstLine: string): boolean => {
  return FEAT_COMMIT_RE.test(firstLine.trim());
};

/** Partitions changed paths into non-test runtime/spec files and docs-model/*.json documentation files. */
export const classifyHookFiles = (files: readonly string[]): HookFileClassification => {
  const runtimeFiles: string[] = [];
  const docsModelFiles: string[] = [];
  for (const file of files) {
    if (RUNTIME_FILE_RE.test(file) && !(TEST_FILE_RE.test(file))) {
      runtimeFiles.push(file);
    }
    if (DOCS_MODEL_RE.test(file)) {
      docsModelFiles.push(file);
    }
  }
  return { docsModelFiles, runtimeFiles };
};

/** Evaluates whether a commit satisfies Lion's feat-requires-docs-model rule over its full effective changeset. */
export const evaluateFeatDocsPolicy = (input: FeatDocsPolicyInput): FeatDocsPolicyResult => {
  if (input.isMerge || !(isFeatCommitMessage(input.firstLine))) {
    return { "ok": true, "reason": "exempt", "runtimeFiles": [] };
  }
  const classified = classifyHookFiles(input.effectiveFiles);
  if (classified.runtimeFiles.length === 0) {
    return { "ok": true, "reason": "no-runtime-files", "runtimeFiles": [] };
  }
  if (classified.docsModelFiles.length > 0) {
    return { "ok": true, "reason": "docs-model-updated", "runtimeFiles": classified.runtimeFiles };
  }
  return { "ok": false, "reason": "feat commit modifies runtime code or specs without updating Lion docs under docs-model/.", "runtimeFiles": classified.runtimeFiles };
};

const resolveRepoGitDir = (repoRoot: string): string | undefined => {
  const res = spawnSync("git", ["rev-parse", "--git-dir"], { "cwd": repoRoot, "encoding": "utf8", "env": cleanGitEnv() });
  if (res.status !== 0) {
    return undefined;
  }
  const raw = ((res.stdout ?? "")).trim();
  if (raw.length === 0) {
    return undefined;
  }
  return isAbsolute(raw) ? raw : join(repoRoot, raw);
};

/** Persists the git prepare-commit-msg source token into <git-dir>/lion-commit-source for commit-msg. */
export const recordPrepareCommitSource = (repoRoot: string, source: string | undefined, sha: string | undefined): string => {
  const encoded = encodePrepareCommitSource(source, sha);
  const gitDir = resolveRepoGitDir(repoRoot);
  if (gitDir) {
    writeFileSync(join(gitDir, COMMIT_SOURCE_STATE_FILE), `${encoded}\n`, "utf8");
  }
  return encoded;
};

/** Reads and cleans up <git-dir>/lion-commit-source while also checking MERGE_HEAD for active merges. */
export const readAndConsumeCommitSource = (repoRoot: string): CommitSourceMode => {
  const gitDir = resolveRepoGitDir(repoRoot);
  if (!(gitDir)) {
    return parseCommitSource("normal");
  }
  const hasMergeHead = existsSync(join(gitDir, "MERGE_HEAD"));
  const statePath = join(gitDir, COMMIT_SOURCE_STATE_FILE);
  let raw = "normal";
  if (existsSync(statePath)) {
    raw = readFileSync(statePath, "utf8");
    try {
      unlinkSync(statePath);
    } catch (err) {
      {

      }
    }
  }
  const parsed = parseCommitSource(raw);
  return { "isAmend": parsed.isAmend, "isMerge": (hasMergeHead || parsed.isMerge), "source": parsed.source };
};

/** Computes the full effective changed file list of the commit being created: diffs index against HEAD^ (or EMPTY_TREE_SHA for root commits) on --amend, empty on merge, and against HEAD on normal commits. */
export const computeEffectiveCommitFiles = (repoRoot: string, mode: CommitSourceMode): readonly string[] => {
  if (mode.isMerge) {
    return [];
  }
  const targetRef = mode.isAmend ? "HEAD^" : "HEAD";
  const verify = spawnSync("git", ["rev-parse", "--verify", "-q", targetRef], { "cwd": repoRoot, "encoding": "utf8", "env": cleanGitEnv() });
  const baseRef = verify.status === 0 ? targetRef : EMPTY_TREE_SHA;
  const diff = spawnSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR", baseRef], { "cwd": repoRoot, "encoding": "utf8", "env": cleanGitEnv() });
  if (diff.status !== 0) {
    return [];
  }
  return (((((diff.stdout ?? "")).split("\n")).map(((line) => line.trim()))).filter(((line) => line.length > 0))).sort();
};
