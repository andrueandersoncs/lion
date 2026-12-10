/**
 * CLI entrypoint for bun run regen synchronizing generated-artifacts manifests, specs, builds, docs, and project history.
 */

import { spawnSync } from "node:child_process";
import { syncGeneratedArtifactsManifest } from "./src/generated-artifacts-manifest.ts";
import { HISTORY_OUTPUT_FILES } from "./src/generated-paths.ts";
import {
  classifyConflicts,
  generatedPathsOf,
  resolveFrictionConflictsInRepo,
  shouldRetryHistoryWrite,
  snapshotFileHashes,
} from "./src/regen.ts";
import { runMetricsCli } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

const runStep = (cmd: string, args: readonly string[]): void => {
  const res = spawnSync(cmd, [...args], { cwd: REPOSITORY, stdio: "inherit" });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
};

/** Executes bun run regen [--all] [--check] [--resolve-generated [--theirs]]. */
export const runRegenCli = (argv: readonly string[]): void => {
  const args = runMetricsCli(
    {
      knownFlags: ["all", "check", "resolve-generated", "theirs"],
      name: "regen",
    },
    argv
  );
  const resolveGenerated = args.flag("resolve-generated");
  const useTheirs = args.flag("theirs");
  const checkOnly = args.flag("check");
  let extractAll = args.flag("all");
  if (resolveGenerated) {
    const diff = spawnSync("git", ["diff", "--name-only", "--diff-filter=U"], {
      cwd: REPOSITORY,
      encoding: "utf8",
    });
    if (diff.status !== 0) {
      console.error("Failed to inspect unmerged git paths.");
      process.exit(diff.status ?? 1);
    }
    let conflicted = (diff.stdout ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (conflicted.includes("history/research/probes.json")) {
      const hasMerge =
        spawnSync("git", ["rev-parse", "--verify", "MERGE_HEAD"], {
          cwd: REPOSITORY,
          encoding: "utf8",
        }).status === 0;
      const incomingRef = hasMerge ? "MERGE_HEAD" : "REBASE_HEAD";
      console.log(
        `Folding conflicted legacy history/research/probes.json from ${incomingRef} into history/research/probes/*.json...`
      );
      runStep("bun", ["run", "history", "merge-probes", incomingRef]);
      runStep("git", ["rm", "-f", "history/research/probes.json"]);
      runStep("git", ["add", "history/research/probes"]);
      conflicted = conflicted.filter(
        (f) => f !== "history/research/probes.json"
      );
    }
    const frictionOutcome = resolveFrictionConflictsInRepo(
      REPOSITORY,
      conflicted
    );
    for (const p of frictionOutcome.resolved) {
      console.log(`Auto-merged conflicted ${p} by friction_lesson id.`);
    }
    for (const item of frictionOutcome.failed) {
      console.error(`Could not auto-merge ${item.path}: ${item.error}`);
    }
    conflicted = [...frictionOutcome.remaining];
    const generatedTargets = generatedPathsOf(REPOSITORY);
    const classified = classifyConflicts(conflicted, generatedTargets);
    if (classified.handwritten.length > 0) {
      console.error(
        `Cannot auto-resolve generated files while handwritten conflicts remain:\n${(classified.handwritten.map((f) => `  - ${f}`)).join("\n")}`
      );
      process.exit(1);
    }
    if (classified.generated.length > 0) {
      const side = useTheirs ? "--theirs" : "--ours";
      console.log(
        `Resetting ${classified.generated.length} conflicted generated file(s) with ${side} before regenerating...`
      );
      runStep("git", ["checkout", side, "--", ...classified.generated]);
      extractAll = true;
    }
  }
  if (checkOnly) {
    const artifactSync = syncGeneratedArtifactsManifest(REPOSITORY, true);
    if (!artifactSync.ok) {
      console.error(
        `Generated artifact manifest drift in: ${artifactSync.drift.join(", ")}. Run \`bun run regen\`.`
      );
      process.exit(1);
    }
    runStep("bun", [
      "run",
      "extract",
      ...(extractAll ? ["--check"] : ["--changed", "--check"]),
    ]);
    runStep("bun", ["run", "docs", "--check"]);
    runStep("bun", ["run", "history", "check"]);
  } else {
    syncGeneratedArtifactsManifest(REPOSITORY, false);
    runStep("bun", ["run", "extract", ...(extractAll ? [] : ["--changed"])]);
    runStep("bun", ["run", "build"]);
    runStep("bun", ["run", "docs"]);
    const beforeHistory = snapshotFileHashes(REPOSITORY, HISTORY_OUTPUT_FILES);
    const firstHistory = spawnSync("bun", ["run", "history", "write"], {
      cwd: REPOSITORY,
      stdio: "inherit",
    });
    const firstCode = firstHistory.status ?? 1;
    if (firstCode !== 0) {
      const afterHistory = snapshotFileHashes(REPOSITORY, HISTORY_OUTPUT_FILES);
      if (shouldRetryHistoryWrite(beforeHistory, afterHistory, firstCode)) {
        console.log(
          "History outputs updated during first pass; running one convergence pass of history write..."
        );
        runStep("bun", ["run", "history", "write"]);
      } else {
        process.exit(firstCode);
      }
    }
  }
};

if (import.meta.main) {
  runRegenCli(process.argv.slice(2));
}
