/** Trusted checkout selects acceptance cases before delegating work. Never ask a worker to grade itself. */
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { runGitSync } from "./factory-exec.ts";
import { buildWorkerEnv } from "./harness.ts";

export type CandidateVerifier = (
  cwd: string,
  sha: string
) => {
  readonly ok: boolean;
  readonly output?: string;
  readonly failedAssertions?: number;
};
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
  "vitest.shared.ts",
  "bunfig.toml",
  ":(glob)**/vitest*.ts",
  ":(glob)**/bunfig.toml",
  "biome.jsonc",
  "policy",
  "packages/metrics",
  ":(glob)packages/*/package.json",
  ":(glob)packages/*/vitest.config.*",
  "packages/factory/src/application.ts",
  "packages/factory/src/tests/agent-instructions.test.ts",
  "packages/factory/src/tests/application.test.ts",
  "packages/factory/src/tests/evidence.test.ts",
  "packages/factory/src/tests/intent-brief.test.ts",
  "packages/factory/src/tests/judgment.test.ts",
  "packages/factory/src/tests/project-register.test.ts",
  "packages/factory/src/tests/project.test.ts",
  "packages/factory/src/tests/engineering.test.ts",
  "packages/factory/src/tests/review-coverage.test.ts",
  "packages/factory/src/lion/application.json",
  "packages/factory/src/lion/engineering-proofs.json",
  "packages/factory/src/acceptance.ts",
  "packages/factory/src/bench-runner.ts",
  "packages/factory/src/bench-report.ts",
  "packages/factory/src/worker-clock.ts",
  "packages/factory/src/lion/worker-clock.json",
  "packages/factory/src/acp-client.ts",
  "packages/factory/src/harness.ts",
  "factory/scorers",
  "factory/benchmarks",
  "factory/factory.yaml",
  "factory/project.json",
  "packages/factory/src/project.ts",
];
const controllerInputs = [
  "packages/factory/src/engineering.ts",
  "packages/factory/src/judgment.ts",
  "packages/factory/src/lion/judgment.json",
  "packages/factory/src/lion/judgment-plan.json",
  "packages/factory/src/factory-prompts.ts",
  "packages/factory/src/lion/engineering.json",
  "packages/factory/src/scorers.ts",
  "packages/factory/src/verified-merge.ts",
  "packages/factory/src/factory-metrics.ts",
  "packages/factory/src/factory-types.ts",
  "packages/factory/src/factory-orchestrator.ts",
  "packages/factory/src/factory-exec.ts",
  "packages/factory/src/improvement.ts",
  "packages/factory/src/scout.ts",
  "packages/factory/src/lion/improvement.json",
  "packages/factory/src/evidence.ts",
  "packages/factory/src/runtime-kernel.ts",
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
    exitCode: res.status,
    ok: res.status === 0,
    output: output.slice(-3000),
    stdout: res.stdout ?? "",
  };
};

/** A harness exception, timeout or unrelated assertion cannot calibrate a held case. */
export function heldAssertion(messages: unknown, held: string, site?: number) {
  if (
    !Array.isArray(messages) ||
    messages.length !== 1 ||
    typeof messages[0] !== "string"
  ) {
    return false;
  }
  const lines = messages[0].split("\n");
  const failure = lines.findIndex((line: string) =>
    /^(?:Failure: )?AssertionError: /u.test(line)
  );
  if (failure < 0) {
    return false;
  }
  const frame = lines
    .slice(failure + 1)
    .find(
      (line: string) =>
        line.trimStart().startsWith("at ") &&
        !/\/node_modules\/(?:vitest|@vitest\/expect|chai)\//u.test(line)
    );
  const location = frame?.match(/:([1-9]\d*):[1-9]\d*\)?$/u);
  return Boolean(
    frame &&
      location &&
      frame.slice(0, location.index).endsWith(`/${held}`) &&
      (site === undefined || Number(location[1]) === site)
  );
}

/** Capture test source from a commit in the controller, never from the candidate. */
export const freezeAcceptance = (
  root: string,
  sha: string,
  slug?: string,
  externalTest?: string,
  baseline: string | undefined = slug === undefined ? sha : undefined
): CandidateVerifier & {
  readonly calibrate: () => { failedAssertions: number; digest: string };
  readonly digest: string;
  readonly sourceDigest: string;
  readonly evaluatorSha: string;
} => {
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
  if (snapshots.some(({ source }) => !source.trim())) {
    throw new Error("Empty acceptance source");
  }
  const digest = createHash("sha256")
    .update(JSON.stringify(snapshots))
    .digest("hex");
  const evaluate = (candidate: string, head: string, control = false) => {
    if (!/^[a-f0-9]{40}$/.test(head)) {
      return { ok: false, output: "Missing exact candidate SHA" };
    }
    const cwd = mkdtempSync(join(tmpdir(), "lion-acceptance-"));
    try {
      const status = runGitSync(candidate, ["status", "--porcelain"]);
      if (
        !status.ok ||
        status.stdout.trim() ||
        runGitSync(candidate, ["rev-parse", "HEAD"]).stdout.trim() !== head
      ) {
        return {
          ok: false,
          output: "Commit the exact candidate before acceptance",
        };
      }
      if (
        !control &&
        baseline &&
        (!runGitSync(candidate, ["merge-base", "--is-ancestor", baseline, head])
          .ok ||
          baseline === head ||
          runGitSync(candidate, ["rev-parse", `${baseline}^{tree}`]).stdout ===
            runGitSync(candidate, ["rev-parse", `${head}^{tree}`]).stdout)
      ) {
        return {
          ok: false,
          output: "Candidate must change the pinned starting tree",
        };
      }
      if (!control && (!slug || baseline)) {
        const policy = runGitSync(candidate, [
          "diff",
          "--name-only",
          baseline ?? sha,
          head,
          "--",
          ...protectedInputs,
          ...(slug ? [] : controllerInputs),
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
      const copy = runGitSync(candidate, [
        "clone",
        "--no-checkout",
        "--no-hardlinks",
        "--quiet",
        "--",
        resolve(candidate),
        cwd,
      ]);
      if (!copy.ok) {
        return { ok: false, output: copy.stderr };
      }
      const checkout = runGitSync(cwd, [
        "checkout",
        "--quiet",
        "--detach",
        head,
      ]);
      if (!checkout.ok) {
        return { ok: false, output: checkout.stderr };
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
        if (
          realpathSync(dirname(path)) !== join(realpathSync(cwd), dirname(held))
        ) {
          return { ok: false, output: "Unexpected acceptance directory" };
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
          if (
            data.testResults?.length !== 1 ||
            realpathSync(data.testResults[0].name) !== realpathSync(path)
          ) {
            return {
              ok: false,
              output: "Acceptance report does not identify the held case",
            };
          }
          if (!checked.ok) {
            const failures = data.testResults.flatMap(
              (r: {
                assertionResults: { status: string; fullName: string }[];
              }) =>
                r.assertionResults
                  .filter((a) => a.status === "failed")
                  .map((a) => a.fullName)
            );
            return {
              ok: false,
              failedAssertions:
                failures.length > 0 &&
                data.testResults[0].assertionResults.every(
                  (a: { status: string; failureMessages?: unknown }) =>
                    a.status === "passed" ||
                    (a.status === "failed" &&
                      heldAssertion(a.failureMessages, held))
                ) &&
                checked.exitCode === 1 &&
                data.success === false &&
                data.numFailedTests === failures.length &&
                data.numPassedTests + failures.length === data.numTotalTests &&
                data.testResults[0].assertionResults.length ===
                  data.numTotalTests &&
                !/timed out|worker exited|beforeAll hook/i.test(
                  JSON.stringify(data.testResults)
                )
                  ? failures.length
                  : 0,
              output: `${file} ${failures.length} failed assertions: ${failures.join(", ").slice(0, 1800)}`,
            };
          }
          if (
            !(
              data.success === true &&
              Number.isSafeInteger(data.numPassedTests) &&
              data.numPassedTests > 0
            ) ||
            data.testResults[0].assertionResults.length !==
              data.numPassedTests ||
            !data.testResults[0].assertionResults.every(
              (a: { status: string }) => a.status === "passed"
            ) ||
            data.numFailedTests !== 0 ||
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
      const after = runGitSync(cwd, [
        "status",
        "--porcelain",
        "--untracked-files=no",
      ]);
      if (
        !after.ok ||
        after.stdout.trim() ||
        runGitSync(cwd, ["rev-parse", "HEAD"]).stdout.trim() !== head
      ) {
        return { ok: false, output: "Acceptance changed the evaluated tree" };
      }
      return { ok: true, output: `Accepted ${head} against ${sha}` };
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  };
  const verify: CandidateVerifier = (candidate, head) =>
    evaluate(candidate, head);
  const calibrate = () => {
    if (!(baseline && slug)) {
      throw new Error("Expected a pinned benchmark task");
    }
    const dir = mkdtempSync(join(tmpdir(), "lion-control-"));
    try {
      const copy = runGitSync(root, [
        "clone",
        "--local",
        "--no-checkout",
        root,
        dir,
      ]);
      if (!copy.ok) {
        throw new Error(copy.stderr);
      }
      const replay = (rev: string) => {
        const detached = runGitSync(dir, ["checkout", "-q", "--detach", rev]);
        if (!detached.ok) {
          throw new Error(detached.stderr);
        }
        return evaluate(dir, rev, true);
      };
      const red = replay(baseline);
      const green = replay(sha);
      if (
        !green.ok ||
        red.ok ||
        !("failedAssertions" in red) ||
        !red.failedAssertions
      ) {
        throw new Error(
          `Uncalibrated benchmark ${slug}: require a failing assertion on the pin and a complete passing controller. Base: ${red.output}, controller: ${green.output}`
        );
      }
      return { failedAssertions: red.failedAssertions, digest };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const sourceDigest = createHash("sha256")
    .update(JSON.stringify(snapshots.map(({ source }) => source)))
    .digest("hex");
  return Object.assign(verify, {
    digest,
    sourceDigest,
    evaluatorSha: sha,
    calibrate,
  });
};
