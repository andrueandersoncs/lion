// Generated from specs/metrics/merge-main.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure worktree inspection and readiness planning helpers for `bun run merge-main`. Prevents concurrent worktree agents from colliding on the `main` worktree when another session holds an active `MERGE_HEAD`, `REBASE_HEAD`, `CHERRY_PICK_HEAD`, `index.lock`, or uncommitted files.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isArtifactSourcePath matches site-runtime artifact inputs and rejects unrelated repository paths (proved: true, proof/valid?: true)
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanGitEnv, gitEnvForCwd } from "./git-env.ts";
import { isArtifactGeneratedPath, regenActionsFor, resolveGitDir } from "./merge-driver.ts";
import { classifyConflicts } from "./regen.ts";

export interface WorktreeEntry {
  readonly bare: boolean;
  readonly branch?: string | undefined;
  readonly detached: boolean;
  readonly head?: string | undefined;
  readonly path: string;
}

export interface WorktreeGitState {
  readonly branch?: string | undefined;
  readonly dirtyFiles: readonly string[];
  readonly indexLocked: boolean;
  readonly inProgressOp?: InProgressGitOp | undefined;
  readonly mergeHead?: string | undefined;
  readonly path: string;
}

export interface MergeBlocker {
  readonly code: MergeBlockerCode;
  readonly detail: string;
}

export interface MergeReadiness {
  readonly blockers: readonly MergeBlocker[];
  readonly ready: boolean;
}

export interface MergeMainCliOptions {
  readonly checkOnly: boolean;
  readonly continueMerge: boolean;
  readonly maxRetries: number;
  readonly traceUnmapped: boolean;
  readonly viaMergeQueue: boolean;
  readonly waitSeconds: number;
}

export interface PreCommitMergeRegenPlan {
  readonly generatedPathsToStage: readonly string[];
  readonly handwrittenConflicts: readonly string[];
  readonly needsArtifacts: boolean;
  readonly needsBuild: boolean;
  readonly needsDocs: boolean;
  readonly needsExtract: boolean;
  readonly needsHistory: boolean;
  readonly needsInstall: boolean;
  readonly needsReanchor: boolean;
}

export interface LiftedMergeClobber {
  readonly specPath: string;
  readonly targetPath: string;
}

export type InProgressGitOp = "cherry-pick" | "merge" | "rebase";

export type MergeBlockerCode = | "current-dirty"
  | "current-in-progress-op"
  | "current-index-locked"
  | "detached-head"
  | "main-bare-config"
  | "main-dirty"
  | "main-in-progress-op"
  | "main-index-locked"
  | "main-worktree-missing"
  | "on-main-branch"
  | "unclaimed-commits";

export type MergeConflictKind = "generated" | "handwritten" | "none";

export type FastForwardRetryDecision = | "abort-handwritten-conflict"
  | "abort-main-busy"
  | "abort-max-retries"
  | "complete"
  | "retry";

export const DEFAULT_MERGE_RETRIES = 2;

export const MAX_MERGE_RETRIES = 5;

const DEFAULT_WAIT_SECONDS = 120;

const BRANCH_REF_PREFIX = "refs/heads/";

const BLOCK_SPLIT_RE = /\r?\n\r?\n/;

const LINE_SPLIT_RE = /\r?\n/;

const PORCELAIN_PREFIX_RE = /^[ MADRCU?!]{1,2}\s+/;

const UNCLAIMED_LINE_RE = /^([0-9a-f]{7,40})\s+/;

const SPEC_EXTRACT_COMPILER_FILES = new Set(["packages/metrics/src/code.ts", "packages/metrics/src/extract-batch.ts", "packages/metrics/src/extract-ts-barrel.ts", "packages/metrics/src/extract-ts-core.ts", "packages/metrics/src/extract-ts.ts", "packages/metrics/src/lion-compiler.ts", "packages/metrics/src/lion.ts", "packages/metrics/src/spec-expr-refs.ts", "packages/metrics/src/spec-grammar-helpers.ts", "packages/metrics/src/spec-grammar-rules.ts", "packages/metrics/src/spec-unused-symbols-kernel.ts", "packages/metrics/src/spec-unused-symbols.ts", "packages/metrics/src/spec-unresolved-constant-kernel.ts", "packages/metrics/src/spec-unresolved-constants.ts", "policy/spec-targets.json"]);

export const CAPABILITY_ATLAS_PATH = "packages/examples/capability-atlas.json";

const WORKSPACE_PACKAGE_JSON_RE = /^packages\/[^/]+\/package\.json$/;

const MUTATION_ANCHOR_SOURCE_PREFIXES = ["packages/core/src/", "specs/"] as const;

const MUTATION_ANCHOR_SOURCE_FILES = new Set(["packages/metrics/src/message-rules.json", "packages/metrics/src/mutations.ts"]);

const DEFAULT_BUILD_TRIGGER_PREFIXES = ["packages/agent/", "packages/cli/", "packages/core/", "packages/examples/", "packages/repl/", "packages/site-runtime/", "packages/typesafe-ai/", "packages/ui/", "specs/"] as const;

const DOC_SOURCE_PREFIXES = ["docs-model/", "history/releases/", "packages/examples/", "packages/site-runtime/"] as const;

const DOC_SOURCE_FILES = new Set(["packages/cli/src/index.ts", "packages/cli/src/mcp.ts", "packages/cli/src/server.ts"]);

const HISTORY_SOURCE_PREFIXES = ["history/notes/", "history/releases/", "history/research/probes/"] as const;

const HISTORY_SOURCE_FILES = new Set(["history/core.json", "history/outputs.json"]);

const parseWaitValue = (raw: string | undefined): number => {
  if ((raw === undefined) || raw.startsWith("--")) {
    {
      return DEFAULT_WAIT_SECONDS;
    }
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && (parsed > 0) ? Math.floor(parsed) : 0;
};

const parseRetryValue = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) {
    {
      return fallback;
    }
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && (parsed >= 0) ? Math.min(MAX_MERGE_RETRIES, Math.floor(parsed)) : fallback;
};

const readNamedOption = (argv: readonly string[], index: number, prefix: string): | { readonly advance: number; readonly value: string | undefined }
  | undefined => {
  const arg = argv[index] ?? "";
  if (arg === prefix) {
    {
      const next = argv[(index + 1)];
      const hasValue = (next !== undefined) && !(next.startsWith("--"));
      return { "advance": (hasValue ? 1 : 0), "value": (hasValue ? next : undefined) };
    }
  }
  if (arg.startsWith(`${prefix}=`)) {
    {
      return { "advance": 0, "value": arg.slice((prefix.length + 1)) };
    }
  }
  return undefined;
};

export const parseMergeMainArgs = (argv: readonly string[]): MergeMainCliOptions => {
  let checkOnly = false;
  let continueMerge = false;
  let maxRetries = DEFAULT_MERGE_RETRIES;
  let traceUnmapped = false;
  let viaMergeQueue = false;
  let waitSeconds = 0;
  for (let i = 0; i < argv.length; i += 1) {
    {
      const arg = argv[i] ?? "";
      if ((arg === "--check") || (arg === "--dry-run")) {
        {
          checkOnly = true;
          continue;
        }
      }
      if (arg === "--continue") {
        {
          continueMerge = true;
          continue;
        }
      }
      if (arg === "--trace-unmapped") {
        {
          traceUnmapped = true;
          continue;
        }
      }
      if (arg === "--via-merge-queue") {
        {
          viaMergeQueue = true;
          continue;
        }
      }
      const waitOpt = readNamedOption(argv, i, "--wait");
      if (waitOpt !== undefined) {
        {
          waitSeconds = parseWaitValue(waitOpt.value);
          i += waitOpt.advance;
          continue;
        }
      }
      const retryOpt = readNamedOption(argv, i, "--retries");
      if (retryOpt !== undefined) {
        {
          maxRetries = parseRetryValue(retryOpt.value, maxRetries);
          i += retryOpt.advance;
        }
      }
    }
  }
  return { checkOnly, continueMerge, maxRetries, traceUnmapped, viaMergeQueue, waitSeconds };
};

export const formatUnmappedTestsAdvisory = (unmappedTests: readonly string[]): string | undefined => {
  if (unmappedTests.length === 0) {
    {
      return undefined;
    }
  }
  const preview = (unmappedTests.slice(0, 3)).join(", ");
  const more = unmappedTests.length > 3 ? `, +${unmappedTests.length - 3} more` : "";
  return `[advisory] ${unmappedTests.length} unmapped disk test(s) run as repository=true on every commit (${preview}${more}); run \`bun run affected --map --unmapped\` or pass \`--trace-unmapped\`.`;
};

export const decideFastForwardRetry = (input: {
  readonly attempt: number;
  readonly ffSucceeded: boolean;
  readonly mainReadyAfter: boolean;
  readonly maxRetries: number;
  readonly mergeConflictKind: MergeConflictKind;
}): FastForwardRetryDecision => {
  if (input.mergeConflictKind === "handwritten") {
    {
      return "abort-handwritten-conflict";
    }
  }
  if (!(input.mainReadyAfter)) {
    {
      return "abort-main-busy";
    }
  }
  if (input.ffSucceeded) {
    {
      return "complete";
    }
  }
  const boundedMax = Math.max(0, Math.min(MAX_MERGE_RETRIES, Math.floor(input.maxRetries)));
  return input.attempt < boundedMax ? "retry" : "abort-max-retries";
};

export const parsePorcelainPath = (line: string): string => {
  const withoutStatus = (line.replace(PORCELAIN_PREFIX_RE, "")).trim();
  const arrow = withoutStatus.indexOf(" -> ");
  return arrow === -1 ? withoutStatus : (withoutStatus.slice((arrow + 4))).trim();
};

export const classifyPostMergeDirtyFiles = (dirtyStatusLines: readonly string[], generatedPaths: ReadonlySet<string>): {
  readonly generated: readonly string[];
  readonly handwritten: readonly string[];
} => {
  const generated = [] as string[];
  const handwritten = [] as string[];
  for (const line of dirtyStatusLines) {
    {
      const file = parsePorcelainPath(line);
      if (file.length === 0) {
        {
          continue;
        }
      }
      if (generatedPaths.has(file)) {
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
  return { "generated": ([...(new Set(generated))]).sort(), "handwritten": ([...(new Set(handwritten))]).sort() };
};

const parseWorktreeBlock = (block: string): WorktreeEntry | undefined => {
  let path = "";
  let head: string | undefined;
  let branch: string | undefined;
  let bare = false;
  let detached = false;
  for (const rawLine of block.split(LINE_SPLIT_RE)) {
    {
      const line = rawLine.trim();
      if (line.startsWith("worktree ")) {
        {
          path = (line.slice(("worktree ").length)).trim();
        }
      } else if (line.startsWith("HEAD ")) {
        {
          head = (line.slice(("HEAD ").length)).trim();
        }
      } else if (line.startsWith("branch ")) {
        {
          const ref = (line.slice(("branch ").length)).trim();
          branch = ref.startsWith(BRANCH_REF_PREFIX) ? ref.slice(BRANCH_REF_PREFIX.length) : ref;
        }
      } else if (line === "bare") {
        {
          bare = true;
        }
      } else if (line === "detached") {
        {
          detached = true;
        }
      }
    }
  }
  return path.length > 0 ? { bare, branch, detached, head, path } : undefined;
};

export const parseWorktreeList = (porcelain: string): readonly WorktreeEntry[] => {
  const entries = [] as WorktreeEntry[];
  const blocks = ((porcelain.split(BLOCK_SPLIT_RE)).map(((block) => block.trim()))).filter(((block) => block.length > 0));
  for (const block of blocks) {
    {
      const entry = parseWorktreeBlock(block);
      if (entry !== undefined) {
        {
          entries.push(entry);
        }
      }
    }
  }
  return entries;
};

export const findMainWorktree = (entries: readonly WorktreeEntry[], mainBranch: unknown = "main"): WorktreeEntry | undefined =>
  entries.find(((entry) => !(entry.bare) && (entry.branch === mainBranch)));

export const findAccidentalBareMainWorktree = (entries: readonly WorktreeEntry[], hasWorkingCheckout: (path: string) => boolean): WorktreeEntry | undefined =>
  entries.find(((entry) => entry.bare && hasWorkingCheckout(entry.path)));

const collectWorktreeBlockers = (prefix: "current" | "main", state: WorktreeGitState, allowCurrentMergeContinue: unknown = false): readonly MergeBlocker[] => {
  const blockers = [] as MergeBlocker[];
  if (allowCurrentMergeContinue && (prefix === "current")) {
    {
      if (state.inProgressOp !== "merge") {
        {
          blockers.push({ "code": "current-in-progress-op", "detail": `Current worktree (${state.path}) has no active merge to continue (--continue requires MERGE_HEAD).` });
        }
      }
      if (state.indexLocked) {
        {
          blockers.push({ "code": "current-index-locked", "detail": `current worktree (${state.path}) has an active git index.lock.` });
        }
      }
      return blockers;
    }
  }
  if (state.inProgressOp !== undefined) {
    {
      const extra = (state.inProgressOp === "merge") && (state.mergeHead !== undefined) ? ` (MERGE_HEAD=${state.mergeHead.slice(0, 7)})` : "";
      blockers.push({ "code": `${prefix}-in-progress-op`, "detail": `${prefix} worktree (${state.path}) has an active ${state.inProgressOp} in progress${extra}.` });
    }
  }
  if (state.indexLocked) {
    {
      blockers.push({ "code": `${prefix}-index-locked`, "detail": `${prefix} worktree (${state.path}) has an active git index.lock.` });
    }
  }
  if (state.dirtyFiles.length > 0) {
    {
      blockers.push({ "code": `${prefix}-dirty`, "detail": `${prefix} worktree (${state.path}) has ${state.dirtyFiles.length} uncommitted file(s).` });
    }
  }
  return blockers;
};

export const parseUnclaimedCommitsOutput = (text: string): readonly string[] =>
  ((text.split(LINE_SPLIT_RE)).map(((line) => {
  const m = UNCLAIMED_LINE_RE.exec(line.trim());
  return m === null ? undefined : m[1];
}))).filter(((hash) => hash !== undefined));

export const evaluateMergeReadiness = (input: {
  readonly bareMainPath?: string | undefined;
  readonly continueMerge?: boolean | undefined;
  readonly current: WorktreeGitState;
  readonly main: WorktreeGitState | undefined;
  readonly mainBranch?: string;
  readonly unclaimedCommits?: readonly string[] | undefined;
}): MergeReadiness => {
  const mainBranch = input.mainBranch ?? "main";
  const blockers = [] as MergeBlocker[];
  if ((input.current.branch === undefined) || (input.current.branch.length === 0)) {
    {
      blockers.push({ "code": "detached-head", "detail": `Current worktree (${input.current.path}) is on a detached HEAD.` });
    }
  } else if (input.current.branch === mainBranch) {
    {
      blockers.push({ "code": "on-main-branch", "detail": `Current worktree (${input.current.path}) is already on ${mainBranch}; run merge-main from a feature worktree.` });
    }
  }
  blockers.push(...(collectWorktreeBlockers("current", input.current, (input.continueMerge === true))));
  if ((input.unclaimedCommits !== undefined) && (input.unclaimedCommits.length > 0)) {
    {
      blockers.push({ "code": "unclaimed-commits", "detail": `${input.unclaimedCommits.length} unclaimed feat/fix commit(s) in ${mainBranch}..HEAD (${input.unclaimedCommits.join(", ")}); run \`bun run history unclaimed\` to add grounded claims before merging.` });
    }
  }
  if (input.main === undefined) {
    {
      if (input.bareMainPath === undefined) {
        {
          blockers.push({ "code": "main-worktree-missing", "detail": `No worktree currently has branch '${mainBranch}' checked out.` });
        }
      } else {
        {
          blockers.push({ "code": "main-bare-config", "detail": `Main repository (${input.bareMainPath}) is marked core.bare=true in shared .git/config despite having a working checkout; run \`git config core.bare false\` to restore worktree operations.` });
        }
      }
    }
  } else {
    {
      blockers.push(...(collectWorktreeBlockers("main", input.main)));
    }
  }
  return { blockers, "ready": (blockers.length === 0) };
};

export const isTransientMainBlocker = (blocker: MergeBlocker): boolean =>
  (blocker.code === "main-in-progress-op") || (blocker.code === "main-index-locked");

const runGit = (cwd: string, args: readonly string[]): string | undefined => {
  const res = spawnSync("git", args, { cwd, "encoding": "utf8", "env": gitEnvForCwd(cwd) });
  return res.status === 0 ? res.stdout.trim() : undefined;
};

export const detectInProgressOp = (gitDir: string | undefined, _cwd?: string): {
  readonly inProgressOp?: InProgressGitOp | undefined;
  readonly mergeHead?: string | undefined;
} => {
  if (gitDir === undefined) {
    {
      return {  };
    }
  }
  const mergeHeadPath = join(gitDir, "MERGE_HEAD");
  if (existsSync(mergeHeadPath)) {
    {
      const mergeHead = (readFileSync(mergeHeadPath, "utf8")).trim();
      if (mergeHead.length > 0) {
        {
          return { "inProgressOp": "merge", mergeHead };
        }
      }
    }
  }
  if (existsSync(join(gitDir, "rebase-merge")) || existsSync(join(gitDir, "rebase-apply"))) {
    {
      return { "inProgressOp": "rebase" };
    }
  }
  if (existsSync(join(gitDir, "CHERRY_PICK_HEAD"))) {
    {
      return { "inProgressOp": "cherry-pick" };
    }
  }
  return {  };
};

export const inspectWorktreeGitState = (worktreePath: string): WorktreeGitState => {
  const gitDir = resolveGitDir(worktreePath, cleanGitEnv());
  const branch = runGit(worktreePath, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const statusOut = runGit(worktreePath, ["status", "--porcelain"]) ?? "";
  const dirtyFiles = ((statusOut.split(LINE_SPLIT_RE)).map(((line) => line.trim()))).filter(((line) => line.length > 0));
  const __d0 = detectInProgressOp(gitDir, worktreePath);
  const inProgressOp = __d0.inProgressOp;
  const mergeHead = __d0.mergeHead;
  const indexLocked = (gitDir !== undefined) && existsSync(join(gitDir, "index.lock"));
  return { branch, dirtyFiles, inProgressOp, indexLocked, mergeHead, "path": worktreePath };
};

export const isSpecExtractTriggerPath = (file: string, specTargets?: ReadonlySet<string>): boolean =>
  (file.startsWith("specs/") || SPEC_EXTRACT_COMPILER_FILES.has(file)) || (specTargets?.has(file) ?? false);

export const isDependencyManifestPath = (file: string): boolean =>
  ((file === "bun.lock") || (file === "package.json")) || WORKSPACE_PACKAGE_JSON_RE.test(file);

export const isMutationAnchorSourcePath = (file: string): boolean =>
  MUTATION_ANCHOR_SOURCE_FILES.has(file) || MUTATION_ANCHOR_SOURCE_PREFIXES.some(((prefix) => file.startsWith(prefix)));

export const discoverBuiltPackagePrefixes = (repoRoot: string): readonly string[] => {
  const packagesDir = join(repoRoot, "packages");
  const prefixes = [] as string[];
  if (existsSync(packagesDir)) {
    {
      for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
        {
          if (!(entry.isDirectory())) {
            {
              continue;
            }
          }
          const pkgPath = join(packagesDir, entry.name, "package.json");
          if (!(existsSync(pkgPath))) {
            {
              continue;
            }
          }
          try {
            {
              const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
          readonly scripts?: Readonly<Record<string, unknown>>;
        };
              const buildScript = parsed.scripts?.build;
              if (((typeof buildScript) === "string") && ((buildScript.trim()).length > 0)) {
                {
                  prefixes.push(`packages/${entry.name}/`);
                }
              }
            }
          } catch (_err) {
            {

            }
          }
        }
      }
    }
  }
  prefixes.push("specs/");
  return prefixes.sort();
};

export const isDocSourcePath = (file: string): boolean =>
  (DOC_SOURCE_FILES.has(file) || WORKSPACE_PACKAGE_JSON_RE.test(file)) || DOC_SOURCE_PREFIXES.some(((prefix) => file.startsWith(prefix)));

const isHistorySourcePath = (file: string): boolean =>
  HISTORY_SOURCE_FILES.has(file) || HISTORY_SOURCE_PREFIXES.some(((prefix) => file.startsWith(prefix)));

/** Returns true when a changed repository path is an input to `bun run --cwd packages/site-runtime artifacts` (examples, site-runtime, UI/core sources, CLI registry, policy invariants, spec manifest, specs, or research corpus). */
export const isArtifactSourcePath = (file: string): boolean =>
  (file === "packages/cli/src/index.ts") || (file === "policy/spec-targets.json") || (file).startsWith("packages/core/src/") || (file).startsWith("packages/examples/") || (file).startsWith("packages/site-runtime/") || (file).startsWith("packages/ui/src/") || (file).startsWith("policy/invariants/") || (file).startsWith("research/") || (file).startsWith("specs/");

export const planPreCommitMergeRegen = (input: {
  readonly buildPrefixes?: readonly string[];
  readonly changedFiles: readonly string[];
  readonly conflicted: readonly string[];
  readonly generatedTargets: ReadonlySet<string>;
  readonly sentinelPaths: readonly string[];
  readonly specTargets?: ReadonlySet<string>;
}): PreCommitMergeRegenPlan => {
  const __d1 = classifyConflicts(input.conflicted, input.generatedTargets);
  const generated = __d1.generated;
  const handwritten = __d1.handwritten;
  const allGenerated = ([...(new Set([...(generated), ...(input.sentinelPaths)]))]).sort();
  const actions = regenActionsFor(allGenerated);
  const buildPrefixes = input.buildPrefixes ?? DEFAULT_BUILD_TRIGGER_PREFIXES;
  const needsArtifacts = (actions.artifacts || input.changedFiles.some(isArtifactGeneratedPath)) || input.changedFiles.some(isArtifactSourcePath);
  const needsBuild = input.changedFiles.some(((file) => buildPrefixes.some(((prefix) => file.startsWith(prefix)))));
  const needsDocs = actions.docs || input.changedFiles.some(isDocSourcePath);
  const needsExtract = ([...(input.changedFiles), ...(allGenerated)]).some(((file) => isSpecExtractTriggerPath(file, input.specTargets)));
  const needsHistory = actions.history || input.changedFiles.some(isHistorySourcePath);
  const needsInstall = input.changedFiles.some(isDependencyManifestPath);
  const needsReanchor = input.changedFiles.some(isMutationAnchorSourcePath);
  return { "generatedPathsToStage": allGenerated, "handwrittenConflicts": handwritten, needsArtifacts, needsBuild, needsDocs, needsExtract, needsHistory, needsInstall, needsReanchor };
};

export const formatConflictRecoveryChecklist = (plan: PreCommitMergeRegenPlan): readonly string[] => {
  if (plan.handwrittenConflicts.length === 0) {
    {
      return [];
    }
  }
  const actions = [`Resolve handwritten conflict(s): ${plan.handwrittenConflicts.join(", ")}`];
  if (plan.needsInstall) {
    {
      actions.push("Run `bun install --frozen-lockfile` (merged changes touched bun.lock or package.json)");
    }
  }
  if (plan.needsExtract) {
    {
      actions.push("Run `bun run extract --changed` (merged changes touched specs, extractor files, or generated spec targets)");
    }
  }
  if (plan.needsBuild) {
    {
      actions.push("Run `bun run build` (merged changes touched compiled packages or specs)");
    }
  }
  if (plan.needsReanchor) {
    {
      actions.push("Run `bun run mutate --reanchor --write` (merged changes touched mutation-anchored sources)");
    }
  }
  if (plan.needsDocs) {
    {
      actions.push("Run `bun run docs` (doc outputs conflicted or merged)");
    }
  }
  if (plan.needsArtifacts) {
    {
      actions.push("Run `bun run --cwd packages/site-runtime artifacts` (site artifact sources or outputs merged)");
    }
  }
  if (plan.needsHistory) {
    {
      actions.push("Run `bun run history write` (history sources or outputs merged)");
    }
  }
  actions.push("Stage resolved files and run `bun run merge-main --continue` (or run `git commit --no-edit` and re-run `bun run merge-main`)");
  return actions.map(((step, index) => `${index + 1}. ${step}`));
};

export const findMissingResearchReadmeRuns = (readmeText: string, runNames: readonly string[]): readonly string[] =>
  (([...(new Set(runNames))]).filter(((name) => (name.length > 0) && !(readmeText.includes(`| \`${name}\``))))).sort();

/** Detects files lifted into new Lion specs on this branch while main concurrently modified the handwritten target TS file, preventing `bun run extract --changed` from silently clobbering main's edits. */
export const detectLiftedMergeClobbers = (input: {
  readonly branchAddedSpecs: readonly LiftedMergeClobber[];
  readonly mergeHeadModifiedFiles: readonly string[];
  readonly mergeHeadModifiedSpecs?: readonly string[] | undefined;
}): readonly LiftedMergeClobber[] => {
  const modifiedFiles = new Set<string>(input.mergeHeadModifiedFiles);
  const modifiedSpecs = new Set<string>((input.mergeHeadModifiedSpecs ?? []));
  const seen = new Set<string>();
  const clobbers = [] as LiftedMergeClobber[];
  for (const entry of input.branchAddedSpecs) {
    {
      if (!(modifiedFiles.has(entry.targetPath)) || modifiedSpecs.has(entry.specPath)) {
        {
          continue;
        }
      }
      const key = `${entry.targetPath}::${entry.specPath}`;
      if (seen.has(key)) {
        {
          continue;
        }
      }
      seen.add(key);
      clobbers.push({ "specPath": entry.specPath, "targetPath": entry.targetPath });
    }
  }
  return clobbers.sort(((a, b) => a.targetPath !== b.targetPath ? a.targetPath.localeCompare(b.targetPath) : a.specPath.localeCompare(b.specPath)));
};

/** Formats an actionable halt message when lifted-on-branch vs handwritten-on-main merge clobbers are detected. */
export const formatLiftedMergeClobberError = (clobbers: readonly LiftedMergeClobber[]): string | undefined => {
  if (clobbers.length === 0) {
    {
      return undefined;
    }
  }
  const lines = clobbers.map(((item) => `  - ${item.targetPath} (lifted into ${item.specPath})`));
  const first = clobbers[0];
  return `merge-main stopped: ${clobbers.length} target file(s) were lifted into new Lion specs on this branch while main concurrently modified the handwritten TypeScript:\n${lines.join("\n")}\nRunning \`bun run extract --changed\` would silently overwrite main's edits. Reconcile before continuing:\n  1. Inspect main's changes (e.g. \`git checkout MERGE_HEAD -- ${first?.targetPath ?? "<target>"}\` and \`bun run extract --lift ${first?.targetPath ?? "<target>"}\` or port the diff into ${first?.specPath ?? "<spec>"})\n  2. Run \`bun run extract --changed\` and stage the updated spec + target\n  3. Run \`bun run merge-main --continue\``;
};
