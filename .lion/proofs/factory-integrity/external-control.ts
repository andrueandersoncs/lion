/** A public plumbing control with a scripted worker. This cannot measure model performance. */
import { strict as ensure } from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freezeAcceptance } from "../../../packages/factory/src/acceptance.ts";
import { runFactoryBenchmarkSuite } from "../../../packages/factory/src/bench-runner.ts";
import { runGitSync } from "../../../packages/factory/src/factory-exec.ts";
import { createMockHarness } from "../../../packages/factory/src/harness.ts";

const root = process.cwd();
const git = (cwd: string, ...args: string[]) => {
  const r = runGitSync(cwd, args);
  ensure(r.ok, r.stderr);
  return r.stdout.trim();
};
const evaluator = git(root, "rev-parse", "HEAD");
const scratch = mkdtempSync(join(tmpdir(), "lion-external-control-"));
const repo = join(scratch, "repo");
const suite = join(scratch, "default");
try {
  git(root, "clone", "-q", "--local", root, repo);
  git(repo, "config", "user.name", "Fixture");
  git(repo, "config", "user.email", "fixture@example.invalid");
  mkdirSync(join(suite, "tasks"), { recursive: true });
  mkdirSync(join(suite, "acceptance"));
  writeFileSync(
    join(suite, "suite.yaml"),
    `name: Public external control
stage: implement
configurations:
  - name: scripted
    workers:
      - worker: implementer
        model: local-fixture
tasks:
  - arithmetic
`
  );
  writeFileSync(
    join(suite, "tasks", "arithmetic.yaml"),
    `title: Public arithmetic control
prompt: Commit a Lion expression computing six times seven.
successCriteria: Evaluate to forty-two via the public Lion API.
startingRepoRefs:
  - github.com:andrueandersoncs/lion@${evaluator}
`
  );
  const sidecar = join(suite, "acceptance", "arithmetic.test.ts");
  writeFileSync(
    sidecar,
    `import {test,expect} from "vitest";
import {evalLion} from "@lionlang/core";
import {readFileSync} from "node:fs";
test("a correct computation",async()=>{
  const expr = JSON.parse(readFileSync(new URL("../../../../candidate.json",import.meta.url),"utf8"));
  expect(await evalLion(expr)).toBe(42);
});`
  );
  const independent = freezeAcceptance(root, evaluator, "arithmetic", sidecar);
  // A changed test file on disk after dispatch must not change the frozen evaluator.
  writeFileSync(sidecar, 'throw new Error("changed after dispatch")');
  const report = await runFactoryBenchmarkSuite({
    factoryDir: join(root, "factory"),
    repoRoot: repo,
    suiteSlug: "default",
    holdoutDir: scratch,
    rollouts: 2,
    harness: createMockHarness((req) => {
      const cwd = req.repoRoot;
      ensure(cwd);
      ensure.equal(git(cwd, "rev-parse", "HEAD"), evaluator);
      writeFileSync(
        join(cwd, "candidate.json"),
        JSON.stringify(["number/multiply", 6, req.attempt === 0 ? 6 : 7])
      );
      git(cwd, "add", "candidate.json");
      git(cwd, "commit", "-q", "-m", "test: public control");
      return {
        capturedIntentExcerpts: [],
        executionMode: "child_run",
        exitCode: 0,
        nextHeadSha: git(cwd, "rev-parse", "HEAD"),
        ok: true,
        output: "Success claimed by fixture.",
      };
    }),
    verifyTask: (cwd) =>
      Promise.resolve(independent(cwd, git(cwd, "rev-parse", "HEAD"))),
  });
  console.log(JSON.stringify(report, null, 2));
  ensure.deepEqual(
    report.results.map((r) => r.ok),
    [false, true]
  );
  ensure.match(
    report.results[0]?.counterexample ?? "",
    /1 failed assertions: a correct computation/
  );
  ensure.deepEqual(
    report.results.map((r) => r.verifiedByWorld),
    [false, true]
  );
  const summary = report.summaryByConfig[0];
  ensure.equal(summary?.passAt1, 0);
  ensure.equal(summary?.passAtK, 1);
  ensure.equal(summary?.passPowK, 0);
  ensure.equal(summary?.recoveredTasks, 1);
  ensure.equal(summary?.tokensPerVerifiedTask, null);
} finally {
  rmSync(scratch, { force: true, recursive: true });
}
