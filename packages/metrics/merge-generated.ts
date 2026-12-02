#!/usr/bin/env bun
/**
 * Git merge driver & post-merge/post-rewrite regenerator for Lion's generated
 * history and documentation outputs.
 *
 *   bun run packages/metrics/merge-generated.ts --install
 *   bun run packages/metrics/merge-generated.ts %O %A %B %P
 *   bun run packages/metrics/merge-generated.ts --post-merge
 *   bun run packages/metrics/merge-generated.ts --post-rewrite <kind>
 */
import { spawnSync } from "node:child_process";
import {
  consumeMergedGeneratedPaths,
  installMergeDriver,
  isFrictionLedgerPath,
  isMessageRulesPath,
  isPolicyInvariantsPath,
  parseHeadParentCount,
  regenActionsFor,
  resolveFrictionMerge,
  resolveGeneratedMerge,
  resolveGitDir,
  resolveMessageRulesMerge,
  resolvePolicyInvariantsMerge,
  shouldRegenerateAfterMerge,
} from "./src/merge-driver.ts";
import { generatedPathsOf, isGeneratedPath } from "./src/regen.ts";
import { REPOSITORY } from "./src/sources.ts";

const argv = process.argv.slice(2);
const mode = argv[0];

const activeRoot = (): string =>
  resolveGitDir(process.cwd()) === undefined ? REPOSITORY : process.cwd();

const runChecked = (cmd: string, args: readonly string[]): number =>
  spawnSync(cmd, [...args], {
    cwd: activeRoot(),
    stdio: "inherit",
  }).status ?? 1;

const headParentCount = (root: string): number => {
  const parentsOut = spawnSync(
    "git",
    ["rev-list", "--parents", "-n", "1", "HEAD"],
    { cwd: root, encoding: "utf8" }
  );
  return parentsOut.status === 0 ? parseHeadParentCount(parentsOut.stdout) : 2;
};

const regenerateMerged = (kind: "merge" | "rebase" | "other"): void => {
  const root = activeRoot();
  const gitDir = resolveGitDir(root);
  if (gitDir === undefined) {
    return;
  }
  const paths = consumeMergedGeneratedPaths(gitDir);
  if (
    paths.length === 0 ||
    !shouldRegenerateAfterMerge({ kind, parentCount: headParentCount(root) })
  ) {
    return;
  }
  const actions = regenActionsFor(paths);
  if (actions.docs) {
    console.log(
      `[lion-generated] Regenerating docs after ${kind} (${paths.join(", ")})...`
    );
    const code = runChecked("bun", ["run", "docs"]);
    if (code !== 0) {
      process.exit(code);
    }
  }
  if (actions.history) {
    console.log(
      `[lion-generated] Regenerating history outputs after ${kind} (${paths.join(", ")})...`
    );
    const code = runChecked("bun", ["run", "history", "write"]);
    if (code !== 0) {
      process.exit(code);
    }
  }
  if (kind === "rebase" && process.env.LION_AUTO_AMEND_GENERATED !== "0") {
    const status = spawnSync("git", ["status", "--porcelain=v1"], {
      cwd: root,
      encoding: "utf8",
    });
    const modified = status.stdout
      .split("\n")
      .map((line) => line.slice(3).trim())
      .filter((line) => line.length > 0);
    const generatedTargets = generatedPathsOf(root);
    const generatedOnly =
      modified.length > 0 &&
      modified.every((file) => isGeneratedPath(file, generatedTargets));
    if (generatedOnly) {
      const addCode = runChecked("git", ["add", "--", ...modified]);
      if (addCode !== 0) {
        process.exit(addCode);
      }
      const amendCode = runChecked("git", [
        "commit",
        "--amend",
        "--no-edit",
        "--no-verify",
      ]);
      if (amendCode !== 0) {
        process.exit(amendCode);
      }
      console.log(
        `[lion-generated] Updated rebased commit with regenerated ${modified.join(", ")}.`
      );
    }
  }
};

if (mode === "--install") {
  const ok = installMergeDriver(activeRoot());
  if (!ok) {
    console.error("Failed to configure merge.lion-generated in git config.");
    process.exit(1);
  }
} else if (mode === "--post-merge") {
  regenerateMerged("merge");
} else if (mode === "--post-rewrite") {
  const kind = argv[1] === "rebase" ? "rebase" : "other";
  regenerateMerged(kind);
} else {
  const [basePath, currentPath, otherPath, repoPath = ""] = argv;
  if (currentPath === undefined) {
    console.error(
      "Usage: merge-generated.ts --install | --post-merge | --post-rewrite <kind> | %O %A %B %P"
    );
    process.exit(1);
  }
  if (
    isFrictionLedgerPath(repoPath) &&
    basePath !== undefined &&
    otherPath !== undefined
  ) {
    const ok = resolveFrictionMerge({ basePath, currentPath, otherPath });
    if (!ok) {
      process.exit(1);
    }
  } else if (
    isMessageRulesPath(repoPath) &&
    basePath !== undefined &&
    otherPath !== undefined
  ) {
    const ok = resolveMessageRulesMerge({ basePath, currentPath, otherPath });
    if (!ok) {
      process.exit(1);
    }
  } else if (
    isPolicyInvariantsPath(repoPath) &&
    basePath !== undefined &&
    otherPath !== undefined
  ) {
    const ok = resolvePolicyInvariantsMerge({
      basePath,
      currentPath,
      otherPath,
    });
    if (!ok) {
      process.exit(1);
    }
  } else {
    resolveGeneratedMerge({
      basePath,
      currentPath,
      gitDir: resolveGitDir(activeRoot()),
      otherPath,
      repoPath,
    });
  }
}
