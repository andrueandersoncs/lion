import { existsSync } from "node:fs";
import type { CandidateVerifier } from "./acceptance.ts";
import { refreshTaskGitState, runGitSync } from "./factory-exec.ts";
import { removeTaskWorktree } from "./factory-metrics.ts";
import type { LiveFactoryTask } from "./factory-types.ts";

/** Check the verified commit again after serialization. Never merge a movable branch name. */
export const executeLocalVerifiedMerge = (
  task: LiveFactoryTask,
  repoRoot: string,
  verify: CandidateVerifier
): void => {
  const dir = task.worktreePath;
  if (
    !task.mergeAuthorized ||
    task.mergedAt ||
    !task.branch ||
    !dir ||
    !existsSync(dir)
  ) {
    throw new Error("No authorized worktree");
  }
  const git = (cwd: string, ...args: string[]) => {
    const result = runGitSync(cwd, args);
    if (!result.ok) {
      throw new Error(result.stderr || `Git failed: ${args.join(" ")}`);
    }
    return result.stdout.trim();
  };
  const base = git(repoRoot, "rev-parse", "HEAD");
  const approved = task.headSha;
  const clean = () => {
    if (
      git(dir, "status", "--porcelain") ||
      git(dir, "rev-parse", "HEAD") !== approved ||
      git(repoRoot, "rev-parse", `refs/heads/${task.branch}`) !== approved ||
      git(repoRoot, "rev-parse", "HEAD") !== base
    ) {
      throw new Error("Dirty or stale candidate");
    }
  };
  clean();
  if (
    base !== task.baseSha &&
    !runGitSync(dir, ["merge-base", "--is-ancestor", base, approved]).ok
  ) {
    task.mergeAuthorized = false;
    const rebase = runGitSync(dir, ["rebase", base]);
    if (!rebase.ok) {
      runGitSync(dir, ["rebase", "--abort"]);
      throw new Error(
        `Serialized merge queue rebase conflict: ${rebase.stderr}`
      );
    }
    refreshTaskGitState(task, repoRoot);
    const result = verify(dir, task.headSha);
    throw new Error(
      result.ok
        ? "Rebased tree requires fresh review and verification"
        : `Fail-closed post-rebase verification rejected: ${result.output}`
    );
  }
  git(dir, "merge-base", "--is-ancestor", base, approved);
  const verified = verify(dir, approved);
  if (!verified.ok) {
    task.mergeAuthorized = false;
    throw new Error(`Independent acceptance rejected: ${verified.output}`);
  }
  clean();
  if (git(repoRoot, "status", "--porcelain", "--untracked-files=no")) {
    throw new Error("Landing checkout has pending edits");
  }
  task.preMergeRef = `refs/factory/pre-merge/${task.id}`;
  git(repoRoot, "update-ref", task.preMergeRef, base);
  git(repoRoot, "merge", "--ff-only", approved);
  if (git(repoRoot, "rev-parse", "HEAD") !== approved) {
    throw new Error("Unexpected landing commit");
  }
  task.mergedAt = new Date().toISOString();
  task.mergedSha = approved;
  task.mergeAuthorized = false;
  removeTaskWorktree(repoRoot, dir);
  task.worktreePath = null;
};
