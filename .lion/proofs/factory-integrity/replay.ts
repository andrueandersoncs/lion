/** Re-run the published controls locally without invoking an ACP worker.
 * The second negative is structural. The gate-specific negative lives in the mutation catalog.
 */
import { strict as ensure } from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freezeAcceptance } from "../../../packages/factory/src/acceptance.ts";
import {
  assertPinnedRefs,
  loadBenchmarkSuite,
} from "../../../packages/factory/src/bench-runner.ts";
import { runGitSync } from "../../../packages/factory/src/factory-exec.ts";

const root = process.cwd();
const inputs = loadBenchmarkSuite(join(root, "factory"), "lion-factory-bench");
assertPinnedRefs(root, inputs);
const git = (cwd: string, ...args: string[]) => {
  const r = runGitSync(cwd, args);
  ensure(r.ok, r.stderr);
  return r.stdout.trim();
};
const evaluator = git(root, "rev-parse", "HEAD");
const reasons = new Map([
  ["eliminate-vacuous-proofs", /[1-9][0-9]* failed assertions: non-vacuity/],
  [
    "verify-ofs-dominators",
    /^Missing implementation directory for packages\/factory\/src\/tests\/ofs-verifier\.test\.ts$/,
  ],
]);
ensure.equal(reasons.size, inputs.tasks.length);
for (const { slug, startingRefSha } of inputs.tasks) {
  const verify = freezeAcceptance(root, evaluator, slug);
  for (const sha of [startingRefSha, evaluator]) {
    const dir = mkdtempSync(join(tmpdir(), "lion-control-"));
    try {
      git(root, "clone", "-q", "--local", "--no-checkout", root, dir);
      git(dir, "checkout", "-q", "--detach", sha);
      const result = verify(dir, sha);
      console.log(
        JSON.stringify({
          evaluator,
          slug,
          sha,
          ok: result.ok,
          evidence: result.output,
        })
      );
      ensure.equal(result.ok, sha === evaluator);
      const reason = reasons.get(slug);
      ensure(reason);
      if (!result.ok) {
        ensure.match(result.output ?? "", reason);
      }
      ensure.equal(git(dir, "status", "--porcelain"), "");
      ensure.equal(git(dir, "rev-parse", "HEAD"), sha);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  }
}
