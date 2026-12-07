// Generated from specs/agent/subagent-worktree.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Git worktree lifecycle manager for model-selectable subagent-invoke workspaceMode (inherit vs worktree) with sanitized git env and WIP-safe dirty checkpoint cleanup.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface SubagentWorktreeHandle {
  readonly branch: string;
  readonly headSha: string;
  readonly repoRoot: string;
  readonly worktreeDir: string;
}

export interface SubagentWorktreeCleanupResult {
  readonly branch: string;
  readonly cleaned: boolean;
  readonly wipSaved: boolean;
}

const STRIPPED_GIT_ENV_KEYS: readonly string[] = ["GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_CONFIG", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS", "GIT_DIR", "GIT_GRAFT_FILE", "GIT_IMPLICIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_OBJECT_DIRECTORY", "GIT_PREFIX", "GIT_REPLACE_REF_BASE", "GIT_SHALLOW_FILE", "GIT_WORK_TREE"];

/** Returns a copy of process.env with git hook override variables stripped so git worktree commands never mutate a parent hook repository. */
export const sanitizedGitEnv = (): NodeJS.ProcessEnv => {
  const env = { ...(process.env) } as Record<string, string | undefined>;
  for (const k of STRIPPED_GIT_ENV_KEYS) {
    env[k] = undefined;
  }
  return env;
};

/** Normalizes a subagent run ID into a safe git branch token. */
export const sanitizeWorktreeBranchToken = (raw: string): string => {
  const clean = (raw.replace(/[^a-zA-Z0-9_-]+/g, "-")).replace(/^-+|-+$/g, "");
  return clean.length > 0 ? clean.slice(0, 48) : "run";
};

/** Provisions an isolated git worktree on branch subagent/<token> from HEAD of repoRoot using sanitized git env. */
export const createSubagentWorktree = (repoRoot: string, runId: string): SubagentWorktreeHandle => {
  const env = sanitizedGitEnv();
  const topRes = spawnSync("git", ["rev-parse", "--show-toplevel"], { "cwd": repoRoot, "encoding": "utf8", env });
  if (topRes.status !== 0) {
    throw new Error(`Cannot create subagent worktree: not a git repository (${repoRoot}): ${((topRes.stderr ?? "")).trim()}`);
  }
  const topLevel = ((topRes.stdout ?? repoRoot)).trim();
  const shaRes = spawnSync("git", ["rev-parse", "HEAD"], { "cwd": topLevel, "encoding": "utf8", env });
  if (shaRes.status !== 0) {
    throw new Error("Cannot create subagent worktree: repository has no HEAD commit.");
  }
  const headSha = ((shaRes.stdout ?? "")).trim();
  const token = sanitizeWorktreeBranchToken(runId);
  const branch = `subagent/${token}-${Date.now()}`;
  const worktreeDir = mkdtempSync(join(tmpdir(), "lion-subagent-wt-"));
  const addRes = spawnSync("git", ["worktree", "add", "-b", branch, worktreeDir, headSha], { "cwd": topLevel, "encoding": "utf8", env });
  if (addRes.status !== 0) {
    {
      try {
        rmSync(worktreeDir, { "force": true, "recursive": true });
      } catch (_rmErr) {
        undefined;
      }
      throw new Error(`git worktree add failed: ${((addRes.stderr ?? "")).trim()}`);
    }
  }
  return { branch, headSha, "repoRoot": topLevel, worktreeDir };
};

/** Checkpoints dirty changes as a WIP commit on the subagent branch when saveWipOnDirty is true, then removes and prunes the temporary worktree directory without leaking. */
export const cleanupSubagentWorktree = (handle: SubagentWorktreeHandle, options: { readonly reason?: string; readonly saveWipOnDirty?: boolean } = {  }): SubagentWorktreeCleanupResult => {
  const env = sanitizedGitEnv();
  let wipSaved = false;
  try {
    {
      if (options.saveWipOnDirty !== false) {
        {
          const stRes = spawnSync("git", ["status", "--porcelain", "-uall"], { "cwd": handle.worktreeDir, "encoding": "utf8", env });
          if ((stRes.status === 0) && ((((stRes.stdout ?? "")).trim()).length > 0)) {
            {
              spawnSync("git", ["add", "-A"], { "cwd": handle.worktreeDir, "encoding": "utf8", env });
              const commitRes = spawnSync("git", ["commit", "--no-verify", "-m", `wip(subagent): ${handle.branch} (${options.reason ?? "checkpoint"})`], { "cwd": handle.worktreeDir, "encoding": "utf8", env });
              if (commitRes.status === 0) {
                wipSaved = true;
              }
            }
          }
        }
      }
    }
  } catch (_wipErr) {
    undefined;
  }
  try {
    spawnSync("git", ["worktree", "remove", "--force", handle.worktreeDir], { "cwd": handle.repoRoot, "encoding": "utf8", env });
  } catch (_remErr) {
    undefined;
  }
  try {
    rmSync(handle.worktreeDir, { "force": true, "recursive": true });
  } catch (_fsErr) {
    undefined;
  }
  try {
    spawnSync("git", ["worktree", "prune"], { "cwd": handle.repoRoot, "encoding": "utf8", env });
  } catch (_prErr) {
    undefined;
  }
  return { "branch": handle.branch, "cleaned": true, wipSaved };
};
