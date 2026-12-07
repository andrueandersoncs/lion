// Generated from specs/metrics/git-hook-check-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Thin CLI entrypoint for commit-state-aware Husky prepare-commit-msg and commit-msg hooks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { computeEffectiveCommitFiles, evaluateFeatDocsPolicy, readAndConsumeCommitSource, recordPrepareCommitSource } from "./src/git-hook-changeset.ts";
import { runMetricsCli } from "./src/report.ts";

/** Executes prepare-commit-msg source recording or amend-aware commit-msg feat-docs validation. */
export const runGitHookCheckCli = (argv: readonly string[], cwd: string): number => {
  const args = runMetricsCli({ "knownFlags": ["commit-msg", "prepare-commit-msg"], "name": "git-hook-check" }, argv);
  if (args.flag("prepare-commit-msg")) {
    recordPrepareCommitSource(cwd, args.rest[1], args.rest[2]);
    return 0;
  }
  if (args.flag("commit-msg")) {
    const msgFile = args.rest[0];
    if (!(msgFile) || !(existsSync(msgFile))) {
      return 0;
    }
    const firstLine = ((readFileSync(msgFile, "utf8")).split("\n"))[0] ?? "";
    const mode = readAndConsumeCommitSource(cwd);
    const effectiveFiles = computeEffectiveCommitFiles(cwd, mode);
    const result = evaluateFeatDocsPolicy({ effectiveFiles, firstLine, "isMerge": mode.isMerge });
    if (!(result.ok)) {
      console.error(`✗ ${result.reason}`);
      console.error("  Update docs-model/, rebuild docs with `bun run docs`, and stage both.");
      return 1;
    }
    return 0;
  }
  return 0;
};

if (import.meta.main) {
  process.exit(runGitHookCheckCli(process.argv.slice(2), process.cwd()));
}
