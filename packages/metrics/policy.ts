/**
 * CLI entrypoint for evaluating Lion declarative repository policy invariants
 * on the unified 5-in-1 `@lionlang/core` kernel.
 */

import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { cleanGitEnv } from "./src/git-env.ts";
import {
  collectRepoFacts,
  diffRepoPolicy,
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
} from "./src/policy.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

/** Resolves the primary checkout (parent of the shared git common dir) for --new-only comparison. */
const resolvePrimaryCheckoutRoot = (repoRoot: string): string | undefined => {
  const res = spawnSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: repoRoot, encoding: "utf8", env: cleanGitEnv() }
  );
  if (res.status !== 0) {
    return undefined;
  }
  const commonDir = String(res.stdout ?? "").trim();
  return commonDir.length === 0 ? undefined : resolve(dirname(commonDir));
};

const resolveChangedFiles = (repoRoot: string): readonly string[] => {
  const res = spawnSync("git", ["diff", "--name-only", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  const untracked = spawnSync(
    "git",
    ["ls-files", "--others", "--exclude-standard"],
    { cwd: repoRoot, encoding: "utf8", env: cleanGitEnv() }
  );
  const files = new Set<string>();
  for (const raw of [res.stdout, untracked.stdout]) {
    for (const line of String(raw ?? "").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length > 0) {
        files.add(trimmed);
      }
    }
  }
  return [...files].sort();
};

const main = (): void => {
  const args = readArguments(process.argv.slice(2), ["files"]);
  assertKnownFlags("policy", args, ["changed", "files", "json", "new-only"]);
  const showJson = args.flag("json");
  const filesOpt = args.option("files");
  const fileFilters =
    filesOpt === undefined
      ? args.flag("changed")
        ? resolveChangedFiles(REPOSITORY)
        : undefined
      : filesOpt
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
  const policyProgram = loadPolicyProgram(REPOSITORY);
  const facts = collectRepoFacts(REPOSITORY);
  const rawReport = evaluateRepoPolicy(policyProgram, facts);
  const filteredViolations =
    fileFilters === undefined
      ? rawReport.violations
      : rawReport.violations.filter((v) =>
          fileFilters.some(
            (f) =>
              v.subject === f || v.subject.includes(f) || f.includes(v.subject)
          )
        );
  const report =
    fileFilters === undefined
      ? rawReport
      : {
          ...rawReport,
          ok: filteredViolations.length === 0,
          violations: filteredViolations,
        };
  if (args.flag("new-only")) {
    const baseRoot = resolvePrimaryCheckoutRoot(REPOSITORY);
    if (baseRoot !== undefined && baseRoot !== resolve(REPOSITORY)) {
      const baseFacts = collectRepoFacts(baseRoot);
      const diff = diffRepoPolicy(policyProgram, baseFacts, facts);
      const tolerated =
        diff.current.violations.length - diff.newViolations.length;
      if (diff.newViolations.length === 0) {
        console.log(
          `Lion repo policy RATCHET PASSED (0 new violations vs ${baseRoot}; ${tolerated} pre-existing tolerated, ${diff.resolvedViolations.length} resolved)`
        );
      } else {
        console.error(
          `Lion repo policy RATCHET FAILED (${diff.newViolations.length} new violation(s) vs ${baseRoot}):`
        );
        for (const nv of diff.newViolations) {
          console.error(`  [${nv.kind}] ${nv.subject} — ${nv.detail}`);
          const nvHint = formatPolicyHint(nv);
          if (nvHint !== undefined) {
            console.error(`    hint: ${nvHint}`);
          }
        }
        process.exitCode = 1;
      }
      return;
    }
  }
  if (showJson) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    console.log(
      `Lion repo policy PASSED (${report.factCount} facts checked, 0 violations)`
    );
  } else {
    console.error(
      `Lion repo policy FAILED (${report.violations.length} violation(s) across ${report.factCount} facts):`
    );
    for (const v of report.violations) {
      console.error(
        `  [${v.kind}] ${v.subject} — ${v.detail} (wfs-cert: ${v.proofValid})`
      );
      const hint = formatPolicyHint(v);
      if (hint !== undefined) {
        console.error(`    hint: ${hint}`);
      }
    }
  }
  if (!report.ok) {
    process.exitCode = 1;
  }
};

main();
