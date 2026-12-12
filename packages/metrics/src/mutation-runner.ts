/** A runner error, an empty sample and a failed assertion are distinct outcomes. */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Report {
  readonly numFailedTests: number;
  readonly numPassedTests: number;
  readonly numTotalTests: number;
  readonly success: boolean;
  readonly testResults: readonly {
    readonly assertionResults: readonly { readonly status: string }[];
  }[];
}
export const mutationResult = (
  code: number | null,
  report: Report
): boolean => {
  const assertions = report.testResults.flatMap((t) => t.assertionResults);
  const failed = assertions.filter((a) => a.status === "failed").length;
  const passed = assertions.filter((a) => a.status === "passed").length;
  if (
    passed + failed === 0 ||
    failed !== report.numFailedTests ||
    passed !== report.numPassedTests ||
    passed + failed !== report.numTotalTests
  ) {
    throw new Error("Empty or incomplete mutation test sample");
  }
  if (code === 0 && report.success && failed === 0) {
    return true;
  }
  if (code === 1 && !report.success && failed > 0) {
    return false;
  }
  throw new Error("Mutation test runner failed without reliable evidence");
};

export const testsPass = (
  root: string,
  tests: readonly string[],
  where = "core"
): Promise<boolean> =>
  new Promise((resolve, reject) => {
    const reportPath = join(tmpdir(), `${randomUUID()}.json`);
    const child = spawn(
      "bunx",
      [
        "vitest",
        "run",
        "--reporter=json",
        `--outputFile=${reportPath}`,
        ...tests,
      ],
      {
        cwd: join(root, "packages", where),
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    let diagnostics = "";
    child.stdout.resume();
    child.stderr.on("data", (chunk) => {
      diagnostics = (diagnostics + chunk).slice(-1000);
    });
    const limit = setTimeout(() => {
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
      }
      reject(new Error("Mutation timed out"));
    }, 600_000);
    child.on("error", (err) => {
      clearTimeout(limit);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(limit);
      try {
        resolve(
          mutationResult(code, JSON.parse(readFileSync(reportPath, "utf8")))
        );
      } catch (error) {
        reject(new Error(`${String(error)} ${diagnostics}`));
      } finally {
        rmSync(reportPath, { force: true });
      }
    });
  });
