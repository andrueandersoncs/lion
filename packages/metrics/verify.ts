/**
 * Unified verification runner:
 *   bun run verify         fast changed-scope local gate (lint, changed specs, policy, typecheck, changed tests)
 *   bun run verify:ci      full CI parity gate (lint, extract --check/--bootstrap, policy, docs, typecheck, build, quality, oracle, pairs, tests)
 */

import { spawnSync } from "node:child_process";
import { cleanGitEnv } from "./src/git-env.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

interface GateStep {
  readonly args: readonly string[];
  readonly cmd: string;
  readonly label: string;
}

const runStep = (step: GateStep): boolean => {
  console.log(`\n==> ${step.label}`);
  const res = spawnSync(step.cmd, step.args, {
    cwd: REPOSITORY,
    env: cleanGitEnv(),
    stdio: "inherit",
  });
  return res.status === 0;
};

const changedTestFiles = (): readonly string[] => {
  const diff = spawnSync("git", ["diff", "--name-only", "main"], {
    cwd: REPOSITORY,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  const untracked = spawnSync(
    "git",
    ["ls-files", "--others", "--exclude-standard"],
    { cwd: REPOSITORY, encoding: "utf8", env: cleanGitEnv() }
  );
  const tests = new Set<string>();
  for (const raw of [diff.stdout, untracked.stdout]) {
    for (const line of String(raw ?? "").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.endsWith(".test.ts")) {
        tests.add(trimmed);
      }
    }
  }
  return [...tests].sort();
};

const args = readArguments(process.argv.slice(2), []);
assertKnownFlags("verify", args, ["ci"]);
const fullCi = args.flag("ci");

const steps: GateStep[] = fullCi
  ? [
      {
        args: ["run", "check"],
        cmd: "bun",
        label: "Format & lint (ultracite)",
      },
      {
        args: ["run", "extract", "--check"],
        cmd: "bun",
        label: "Verified extraction check",
      },
      {
        args: ["run", "extract", "--bootstrap"],
        cmd: "bun",
        label: "Self-hosted compiler bootstrap fixed point",
      },
      { args: ["run", "policy"], cmd: "bun", label: "Repo policy invariants" },
      {
        args: ["run", "decisions:audit", "--base", "main"],
        cmd: "bun",
        label: "Clean-context decision audit (agy)",
      },
      { args: ["run", "typecheck"], cmd: "bun", label: "Workspace typecheck" },
      { args: ["run", "build"], cmd: "bun", label: "Workspace build" },
      {
        args: ["run", "--cwd", "packages/site-runtime", "docs", "--check"],
        cmd: "bun",
        label: "Docs coverage check",
      },
      {
        args: ["run", "packages/metrics/quality.ts"],
        cmd: "bun",
        label: "6-cell quality scorecard & 23 proofs",
      },
      {
        args: ["run", "packages/metrics/oracle.ts"],
        cmd: "bun",
        label: "Differential solver oracle",
      },
      {
        args: ["run", "packages/metrics/pairs.ts"],
        cmd: "bun",
        label: "Pairwise interop grid",
      },
      { args: ["run", "test"], cmd: "bun", label: "Full workspace test suite" },
    ]
  : [
      {
        args: ["run", "check"],
        cmd: "bun",
        label: "Format & lint (ultracite)",
      },
      {
        args: ["run", "extract", "--changed", "--check"],
        cmd: "bun",
        label: "Changed spec verification",
      },
      { args: ["run", "policy"], cmd: "bun", label: "Repo policy invariants" },
      {
        args: ["run", "decisions:audit"],
        cmd: "bun",
        label: "Clean-context decision audit (agy)",
      },
      { args: ["run", "typecheck"], cmd: "bun", label: "Workspace typecheck" },
    ];

if (!fullCi) {
  const tests = changedTestFiles();
  if (tests.length > 0) {
    steps.push({
      args: ["vitest", "run", ...tests],
      cmd: "bunx",
      label: `Changed tests (${tests.length} file(s))`,
    });
  }
}

for (const step of steps) {
  if (!runStep(step)) {
    console.error(`\nFAILED gate: ${step.label}`);
    process.exit(1);
  }
}
console.log(`\nALL ${steps.length} verification gate(s) PASSED.`);
