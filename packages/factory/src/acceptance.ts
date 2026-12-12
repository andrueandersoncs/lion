/** Trusted checkout selects acceptance cases before delegating work. Never ask a worker to grade itself. */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runGitSync } from "./factory-exec.ts";
import { buildWorkerEnv } from "./harness.ts";

export type CandidateVerifier = (
  cwd: string,
  sha: string
) => { readonly ok: boolean; readonly output?: string };
const acceptanceCases = {
  "eliminate-vacuous-proofs":
    "packages/core/src/logic/tests/non-vacuity.test.ts",
  "verify-ofs-dominators": "packages/factory/src/tests/ofs-verifier.test.ts",
} as const;
const protectedInputs = [
  "package.json",
  "bun.lock",
  "turbo.json",
  "vitest.config.ts",
  "biome.jsonc",
  "policy",
  "packages/metrics",
  ":(glob)packages/*/package.json",
  ":(glob)packages/*/vitest.config.*",
  "packages/factory/src/acceptance.ts",
  "packages/factory/src/bench-runner.ts",
  "factory/scorers",
  "factory/benchmarks",
  "factory/factory.yaml",
  "factory/intent",
  "packages/factory/src/scorers.ts",
  "packages/factory/src/verified-merge.ts",
  "packages/factory/src/factory-metrics.ts",
  "packages/factory/src/factory-orchestrator.ts",
  "packages/factory/src/factory-exec.ts",
  "packages/factory/src/evidence.ts",
  "specs/factory/runtime-kernel.lion.json",
];
const runCheck = (cwd: string, args: string[]) => {
  const res = spawnSync("bun", args, {
    cwd,
    encoding: "utf8",
    env: buildWorkerEnv(),
    timeout: 900_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  const output = [res.error?.message, res.stdout, res.stderr].join("\n");
  return {
    ok: res.status === 0,
    output: output.slice(-3000),
    stdout: res.stdout ?? "",
  };
};

/** Capture test source from a commit in the controller, never from the candidate. */
export const freezeAcceptance = (
  root: string,
  sha: string,
  slug?: string,
  externalTest?: string
): CandidateVerifier => {
  const cases = Object.entries(acceptanceCases).filter(
    ([name]) => slug === undefined || name === slug
  );
  if (!(cases.length || externalTest)) {
    throw new Error(`No independent acceptance case for ${slug}`);
  }
  const snapshots = externalTest
    ? [
        {
          file: "packages/factory/src/tests/holdout.test.ts",
          source: readFileSync(externalTest, "utf8"),
        },
      ]
    : cases.map(([, file]) => {
        const source = runGitSync(root, ["show", `${sha}:${file}`]);
        if (!(source.ok && source.stdout.trim())) {
          throw new Error(`Cannot freeze ${file} at ${sha}`);
        }
        return { file, source: source.stdout };
      });
  return (cwd, head) => {
    const status = runGitSync(cwd, ["status", "--porcelain"]);
    if (
      !status.ok ||
      status.stdout.trim() ||
      runGitSync(cwd, ["rev-parse", "HEAD"]).stdout.trim() !== head
    ) {
      return {
        ok: false,
        output: "Commit the exact candidate before acceptance",
      };
    }
    if (!slug) {
      const policy = runGitSync(cwd, [
        "diff",
        "--name-only",
        sha,
        head,
        "--",
        ...protectedInputs,
      ]);
      if (!policy.ok || policy.stdout.trim()) {
        return {
          ok: false,
          output:
            "Evaluator changes require separate review: " +
            (policy.stdout || policy.stderr),
        };
      }
    }
    const install = runCheck(cwd, [
      "install",
      "--frozen-lockfile",
      "--ignore-scripts",
    ]);
    if (!install.ok) {
      return install;
    }
    const build = runCheck(cwd, [
      "x",
      "turbo",
      "build",
      "--filter=@lionlang/core...",
      "--filter=@lionlang/ui...",
      "--filter=@lionlang/store...",
      "--filter=@lionlang/typesafe-ai...",
    ]);
    if (!build.ok) {
      return build;
    }
    for (const { file, source } of snapshots) {
      const held = join(dirname(file), `acceptance-${randomUUID()}.test.ts`);
      const path = join(cwd, held);
      const report = join(tmpdir(), `${randomUUID()}.json`);
      if (!existsSync(dirname(path))) {
        return {
          ok: false,
          output: `Missing implementation directory for ${file}`,
        };
      }
      try {
        writeFileSync(path, source, { flag: "wx" });
        const checked = runCheck(cwd, [
          "x",
          "vitest",
          "run",
          held,
          "--reporter=json",
          `--outputFile=${report}`,
        ]);
        if (!existsSync(report)) {
          return { ok: false, output: checked.output };
        }
        const data = JSON.parse(readFileSync(report, "utf8"));
        if (!checked.ok) {
          const failures = data.testResults.flatMap(
            (r: { assertionResults: { status: string; fullName: string }[] }) =>
              r.assertionResults
                .filter((a) => a.status === "failed")
                .map((a) => a.fullName)
          );
          return {
            ok: false,
            output: `${file} ${failures.length} failed assertions: ${failures.join(", ").slice(0, 1800)}`,
          };
        }
        if (
          !(data.success && data.numPassedTests > 0) ||
          data.numPassedTests !== data.numTotalTests
        ) {
          return {
            ok: false,
            output: `Incomplete acceptance sample for ${file}`,
          };
        }
      } catch (error) {
        return { ok: false, output: String(error) };
      } finally {
        rmSync(path, { force: true });
        rmSync(report, { force: true });
      }
    }
    if (!slug) {
      const local = runCheck(cwd, ["run", "verify"]);
      if (!local.ok) {
        return local;
      }
    }
    return { ok: true, output: `Accepted ${head} against ${sha}` };
  };
};
