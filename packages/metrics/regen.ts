#!/usr/bin/env bun
// Regenerates extracted specs, package builds, docs, and project history in one shot.
//
//   bun run regen                      extract --changed, build, docs, history write
//   bun run regen --all                extract (all specs), build, docs, history write
//   bun run regen --check              extract --changed --check, docs --check, history check
//   bun run regen --resolve-generated  during a git merge/rebase, reset conflicted generated
//                                      files (--ours by default, or --theirs) and regenerate;
//                                      refuses if handwritten files remain conflicted
import { spawnSync } from "node:child_process";
import { HISTORY_OUTPUT_FILES } from "./src/generated-paths.ts";
import {
  classifyConflicts,
  generatedPathsOf,
  resolveFrictionConflictsInRepo,
  shouldRetryHistoryWrite,
  snapshotFileHashes,
} from "./src/regen.ts";
import { REPOSITORY } from "./src/sources.ts";

const flags = new Set(process.argv.slice(2));
const resolveGenerated = flags.has("--resolve-generated");
const useTheirs = flags.has("--theirs");
const checkOnly = flags.has("--check");
let extractAll = flags.has("--all");

const runStep = (cmd: string, args: readonly string[]): void => {
  const res = spawnSync(cmd, [...args], {
    cwd: REPOSITORY,
    stdio: "inherit",
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
};

if (resolveGenerated) {
  const diff = spawnSync("git", ["diff", "--name-only", "--diff-filter=U"], {
    cwd: REPOSITORY,
    encoding: "utf8",
  });
  if (diff.status !== 0) {
    console.error("Failed to inspect unmerged git paths.");
    process.exit(diff.status ?? 1);
  }
  let conflicted = diff.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (conflicted.includes("history/research/probes.json")) {
    const incomingRef =
      spawnSync("git", ["rev-parse", "--verify", "MERGE_HEAD"], {
        cwd: REPOSITORY,
        encoding: "utf8",
      }).status === 0
        ? "MERGE_HEAD"
        : "REBASE_HEAD";
    console.log(
      `Folding conflicted legacy history/research/probes.json from ${incomingRef} into history/research/probes/*.json...`
    );
    runStep("bun", ["run", "history", "merge-probes", incomingRef]);
    runStep("git", ["rm", "-f", "history/research/probes.json"]);
    runStep("git", ["add", "history/research/probes"]);
    conflicted = conflicted.filter((f) => f !== "history/research/probes.json");
  }
  const frictionOutcome = resolveFrictionConflictsInRepo(
    REPOSITORY,
    conflicted
  );
  for (const path of frictionOutcome.resolved) {
    console.log(`Auto-merged conflicted ${path} by friction_lesson id.`);
  }
  for (const item of frictionOutcome.failed) {
    console.error(`Could not auto-merge ${item.path}: ${item.error}`);
  }
  conflicted = [...frictionOutcome.remaining];
  const generatedTargets = generatedPathsOf(REPOSITORY);
  const { generated, handwritten } = classifyConflicts(
    conflicted,
    generatedTargets
  );
  if (handwritten.length > 0) {
    console.error(
      `Cannot auto-resolve generated files while handwritten conflicts remain:\n${handwritten.map((f) => `  - ${f}`).join("\n")}`
    );
    process.exit(1);
  }
  if (generated.length > 0) {
    const side = useTheirs ? "--theirs" : "--ours";
    console.log(
      `Resetting ${generated.length} conflicted generated file(s) with ${side} before regenerating...`
    );
    runStep("git", ["checkout", side, "--", ...generated]);
    extractAll = true;
  }
}

if (checkOnly) {
  runStep("bun", [
    "run",
    "extract",
    ...(extractAll ? ["--check"] : ["--changed", "--check"]),
  ]);
  runStep("bun", ["run", "docs", "--check"]);
  runStep("bun", ["run", "history", "check"]);
} else {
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
