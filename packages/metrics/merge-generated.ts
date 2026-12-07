#!/usr/bin/env bun
/**
 * Git merge driver & post-merge/post-rewrite regenerator for Lion's generated
 * history and documentation outputs.
 *
 *   bun run packages/metrics/merge-generated.ts --install
 *   bun run packages/metrics/merge-generated.ts %O %A %B %P
 *   bun run packages/metrics/merge-generated.ts --post-merge
 *   bun run packages/metrics/merge-generated.ts --post-rewrite <kind>
 *   bun run packages/metrics/merge-generated.ts --post-checkout [branchFlag]
 */
import { spawnSync } from "node:child_process";
import {
  buildFilteredTurboDirArgs,
  findStaleBuiltPackages,
  findStaleDistBuiltPackageNames,
  refreshStaleBuiltPackages,
  stampAllBuiltPackageDistHashes,
} from "./src/dist-freshness.ts";
import { gitEnvForCwd } from "./src/git-env.ts";
import {
  consumeMergedGeneratedPaths,
  findSemanticMergeRule,
  installMergeDriver,
  parseHeadParentCount,
  regenActionsFor,
  resolveGeneratedMerge,
  resolveGitDir,
  resolveSemanticMergeFile,
  shouldRegenerateAfterMerge,
  syncVitestCacheWithLockfile,
} from "./src/merge-driver.ts";
import { generatedPathsOf, isGeneratedPath } from "./src/regen.ts";
import { runMetricsCli } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";
import {
  buildSpecTargetManifest,
  SPEC_TARGETS_MANIFEST_FILE,
} from "./src/spec-manifest.ts";
import { decideJsonDriverFallback } from "./src/universal-json-merge-kernel.ts";

const cliArgs = runMetricsCli(
  {
    knownFlags: ["install", "post-checkout", "post-merge", "post-rewrite"],
    name: "merge-generated",
  },
  process.argv.slice(2)
);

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
    { cwd: root, encoding: "utf8", env: gitEnvForCwd(root) }
  );
  return parentsOut.status === 0 ? parseHeadParentCount(parentsOut.stdout) : 2;
};

const syncAndLogVitestCaches = (
  root: string,
  gitDir: string | undefined
): void => {
  const cacheSync = syncVitestCacheWithLockfile(root, gitDir);
  if (cacheSync.cleared.length > 0) {
    console.log(
      `[lion-generated] Cleared ${cacheSync.cleared.length} stale Vitest/Vite cache(s) after bun.lock change.`
    );
  }
};

const syncStaleBuiltDist = (root: string): void => {
  if (process.env.LION_POST_MERGE_BUILD === "0") {
    return;
  }
  const stale = findStaleBuiltPackages(root);
  const staleDirs = new Set(findStaleDistBuiltPackageNames(root));
  for (const pkg of stale) {
    staleDirs.delete(pkg.dir.replace("packages/", ""));
  }
  if (stale.length === 0 && staleDirs.size === 0) {
    return;
  }
  if (stale.length > 0) {
    console.log(
      `[lion-generated] Rebuilding ${stale.length} stale dist package(s): ${stale.map((p) => p.name).join(", ")}...`
    );
    const res = refreshStaleBuiltPackages(root, stale);
    if (!res.ok) {
      console.error(
        "[lion-generated] Warning: filtered build failed; run `bun run build` manually."
      );
    }
  }
  if (staleDirs.size > 0) {
    const extras = [...staleDirs].sort();
    console.log(
      `[lion-generated] Rebuilding ${extras.length} additional stale dist package(s): ${extras.join(", ")}...`
    );
    const code = runChecked("bun", buildFilteredTurboDirArgs(extras));
    if (code === 0) {
      stampAllBuiltPackageDistHashes(root);
    }
  }
};

const runExtractIfNeeded = (
  root: string,
  paths: readonly string[],
  kind: string
): void => {
  const specTargets = new Set<string>(buildSpecTargetManifest(root).targets);
  const needsExtract = paths.some(
    (p) => p === SPEC_TARGETS_MANIFEST_FILE || specTargets.has(p)
  );
  if (!needsExtract) {
    return;
  }
  console.log(
    `[lion-generated] Re-extracting spec targets after ${kind} (${paths.join(", ")})...`
  );
  const code = runChecked("bun", ["run", "extract"]);
  if (code !== 0) {
    process.exit(code);
  }
};

const runRegenStep = (
  label: string,
  kind: string,
  paths: readonly string[],
  args: readonly string[]
): void => {
  console.log(
    `[lion-generated] Regenerating ${label} after ${kind} (${paths.join(", ")})...`
  );
  const code = runChecked("bun", args);
  if (code !== 0) {
    process.exit(code);
  }
};

const amendRebasedGeneratedOutputs = (root: string): void => {
  if (process.env.LION_AUTO_AMEND_GENERATED === "0") {
    return;
  }
  const status = spawnSync("git", ["status", "--porcelain=v1"], {
    cwd: root,
    encoding: "utf8",
    env: gitEnvForCwd(root),
  });
  const modified = status.stdout
    .split("\n")
    .map((line) => line.slice(3).trim())
    .filter((line) => line.length > 0);
  const generatedTargets = generatedPathsOf(root);
  const generatedOnly =
    modified.length > 0 &&
    modified.every((file) => isGeneratedPath(file, generatedTargets));
  if (!generatedOnly) {
    return;
  }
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
};

const regenerateMerged = (kind: "merge" | "rebase" | "other"): void => {
  const root = activeRoot();
  const gitDir = resolveGitDir(root);
  if (gitDir === undefined) {
    return;
  }
  syncAndLogVitestCaches(root, gitDir);
  syncStaleBuiltDist(root);
  const paths = consumeMergedGeneratedPaths(gitDir);
  if (
    paths.length === 0 ||
    !shouldRegenerateAfterMerge({ kind, parentCount: headParentCount(root) })
  ) {
    return;
  }
  runExtractIfNeeded(root, paths, kind);
  const actions = regenActionsFor(paths);
  if (actions.docs) {
    runRegenStep("docs", kind, paths, ["run", "docs"]);
  }
  if (actions.artifacts) {
    runRegenStep("site artifacts", kind, paths, [
      "run",
      "--cwd",
      "packages/site-runtime",
      "artifacts",
    ]);
  }
  if (actions.history) {
    runRegenStep("history outputs", kind, paths, ["run", "history", "write"]);
  }
  if (kind === "rebase") {
    amendRebasedGeneratedOutputs(root);
  }
};

if (cliArgs.flag("install")) {
  const root = activeRoot();
  const ok = installMergeDriver(root);
  if (!ok) {
    console.error("Failed to configure merge.lion-generated in git config.");
    process.exit(1);
  }
  syncAndLogVitestCaches(root, resolveGitDir(root));
  syncStaleBuiltDist(root);
} else if (cliArgs.flag("post-merge")) {
  regenerateMerged("merge");
} else if (cliArgs.flag("post-rewrite")) {
  const kind = cliArgs.rest[0] === "rebase" ? "rebase" : "other";
  regenerateMerged(kind);
} else if (cliArgs.flag("post-checkout")) {
  if (cliArgs.rest[0] === undefined || cliArgs.rest[0] === "1") {
    const root = activeRoot();
    syncAndLogVitestCaches(root, resolveGitDir(root));
    syncStaleBuiltDist(root);
  }
} else {
  const [basePath, currentPath, otherPath, repoPath = ""] = cliArgs.rest;
  if (currentPath === undefined) {
    console.error(
      "Usage: merge-generated.ts --install | --post-merge | --post-rewrite <kind> | --post-checkout [branchFlag] | %O %A %B %P"
    );
    process.exit(1);
  }
  const root = activeRoot();
  const hasSemanticRule =
    findSemanticMergeRule(repoPath) !== undefined &&
    basePath !== undefined &&
    otherPath !== undefined;
  const isGeneratedArtifact = isGeneratedPath(repoPath, generatedPathsOf(root));
  const action = decideJsonDriverFallback(hasSemanticRule, isGeneratedArtifact);
  if (action === "semantic-merge") {
    const ok = resolveSemanticMergeFile({
      basePath: basePath as string,
      currentPath,
      otherPath: otherPath as string,
      repoPath,
    });
    if (!ok) {
      spawnSync(
        "git",
        ["merge-file", currentPath, basePath as string, otherPath as string],
        {
          cwd: root,
          env: gitEnvForCwd(root),
        }
      );
      process.exit(1);
    }
  } else if (action === "generated-sentinel") {
    resolveGeneratedMerge({
      basePath,
      currentPath,
      gitDir: resolveGitDir(root),
      otherPath,
      repoPath,
    });
  } else {
    if (basePath !== undefined && otherPath !== undefined) {
      spawnSync("git", ["merge-file", currentPath, basePath, otherPath], {
        cwd: root,
        env: gitEnvForCwd(root),
      });
    }
    process.exit(1);
  }
}
