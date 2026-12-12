/** Re-derive the approved patch from the pinned pre-change source. No checkout
 * mutations, network calls, dispatch, or access to a worker. Run after build. */
import { strict as ensure } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diagnose } from "../../../packages/metrics/src/check-core-overlay.ts";
import {
  approveExtractions,
  planExtractions,
} from "../../../packages/metrics/src/realize-imports.ts";
import { enumerate } from "./architecture.ts";
import input from "./extractions.json";

const before = "f3bf52d166f22499f16942a1215d9f85c842e96e";
const approval =
  "c1dcb3f62acbb952e40d8fc7acf830363282554e6e246ab004dab700d1d1e533";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "lion-extract-")));
try {
  const inputTree = execFileSync(
    "git",
    [
      "archive",
      before,
      "packages/core",
      "vitest.shared.ts",
      "bun.lock",
      "package.json",
    ],
    { maxBuffer: 64 * 1024 * 1024 }
  );
  execFileSync("tar", ["-x", "-C", dir], { input: inputTree });
  symlinkSync(
    join(process.cwd(), "node_modules"),
    join(dir, "node_modules"),
    "dir"
  );
  const expected = enumerate(dir);
  const start = performance.now();
  const { proposal: q, projection } = await planExtractions(dir, input);
  ensure.equal(q.status, "optimal");
  ensure.equal(q.cost, expected);
  ensure.equal(q.digest, approval);
  const planned = performance.now();
  const verified = await approveExtractions(dir, input, q, approval);
  ensure.deepEqual(verified, projection);
  for (const { name, text } of verified.changes) {
    ensure.equal(readFileSync(name, "utf8"), text, `Mismatched ${name}`);
  }
  const total = performance.now();
  const broken = "packages/core/src/logic/envelope.ts";
  const tree = new Map([
    [
      broken,
      `${readFileSync(join(dir, broken), "utf8")}\nconst invalid: number = true;`,
    ],
  ]);
  ensure(diagnose(dir, tree).diagnostics.some(([code]) => code === 2322));
  const graph = q.refinement.checks.find((c) => c.name === "acyclic-core");
  ensure(graph);
  console.log(
    JSON.stringify({
      before,
      approval,
      expected,
      actions: q.witness?.steps.map((s) => s.action.id),
      moved: verified.moved,
      files: verified.changes.length,
      graph: graph.evidence,
      typescript: q.refinement.checks.at(-1)?.evidence,
      rejected: q.refinement.previous.length,
      certificateBytes: JSON.stringify(q).length,
      planMs: planned - start,
      replayMs: total - planned,
      injectedTypeError: 2322,
    })
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
