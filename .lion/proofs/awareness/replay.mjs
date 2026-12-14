// After building Factory, run with Bun at the repository root. The reviewer challenge is simulated.
import {
  strictEqual as eq,
  ok,
  deepStrictEqual as same,
} from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyChangeRisk, isProtectedPath } from "@lionlang/factory";
import { lion } from "../../../skills/lion-research/scripts/lion.mjs";

const root = import.meta.dirname;
const research = ".lion/research/scale/model.json";
const digest = (f) =>
  createHash("sha256").update(readFileSync(f)).digest("hex");
const initial = digest(research);
const temp = mkdtempSync(join(tmpdir(), "lion-awareness-"));
const db = join(temp, "research.json");
const run = (path) => {
  const r = lion([path, "--database", db]);
  if (r.status !== 0) {
    throw new Error(r.stderr || r.stdout);
  }
  return JSON.parse(r.stdout);
};
const execute = (program) => {
  const p = join(temp, "probe.json");
  writeFileSync(p, JSON.stringify(program));
  return run(p);
};
const query = () => run(join(root, "check.lion.json"));
const apply = (program) => {
  execute([...program, true]);
};
const observe = (n, protectedFile) => {
  const files = Array.from({ length: n }, (_, i) =>
    protectedFile && i === 0
      ? "specs/new-area/new-kernel.lion.json"
      : `notes/${i}.txt`
  );
  const profile =
    Number(n > 12).toString() + Number(files.some(isProtectedPath)).toString();
  const value = classifyChangeRisk(files, 12);
  ok(value === "high" || value === "low");
  return [
    "observed_risk",
    profile,
    value === "high" ? "1" : "0",
    `Factory classifier, ${n} ${n === 1 ? "file" : "files"}, ${protectedFile ? "including a kernel" : "notes only"}`,
  ];
};
const results = [];
function check(stage, survivors, open, current) {
  const answer = query();
  same(answer.survivors, survivors);
  same(answer.current, current);
  same(answer.open, open);
  eq(answer.uniqueEither, current.length === 1);
  eq(answer.coverage, true);
  same([answer.scope, answer.checked], [16, 16]);
  same(answer.gaps, []);
  same(answer.omission, ["0111"]);
  same(answer.scopeGrowth, ["another_signal"]);
  same(answer.scopeGrowthCurrent, []);
  same(answer.newChallenge, []);
  same(answer.wrongEvidence, []);
  same(answer.withoutLastCase, ["0110", "0111"]);
  results.push({ stage, revision: digest(db), ...answer });
}
try {
  copyFileSync(research, db);
  const universe = run(join(root, "universe.lion.json"));
  same(
    universe.policy,
    Array.from({ length: 16 }, (_, i) => i.toString(2).padStart(4, "0"))
  );
  const frame = JSON.parse(
    readFileSync(join(root, "coverage.lion.json"), "utf8")
  );
  apply([
    ...frame,
    [
      "fact",
      ["comprehensiveness_proof", "risk-awareness", "probes/check.lion.json"],
      ...universe.policy.map((id) => ["risk_scope", id]),
    ],
  ]);
  const cases = [observe(1, false), observe(1, true), observe(13, false)];
  apply(["begin", ["fact", ...cases]]);
  check("Original evidence", ["0110", "0111"], [], []);
  apply(["begin", ["fact", ["challenge", "both signals", "11"]]]);
  check(
    "Reviewer asks about both signals",
    ["0110", "0111"],
    ["both signals"],
    []
  );
  const both = observe(13, true);
  apply(["begin", ["fact", both]]);
  check("New result awaits review", ["0111"], ["both signals"], []);
  apply(["begin", ["fact", ["investigation", "both signals", both[3]]]]);
  check("Evidence linked to challenge", ["0111"], [], ["0111"]);
  eq(results.at(-1).xorRejected, true);
  eq(new Set(results.map((s) => s.revision)).size, 4);
  const support = execute(["why", ["refuted", "0110", "11"]]);
  ok(JSON.stringify(support).includes(both[3]));
  const prior = run(".lion/research/scale/probes/complete.json");
  ok(
    prior.complete &&
      prior.valid &&
      !prior.vacuous &&
      prior.lemmaValid &&
      prior.sensitive
  );
  eq(digest(research), initial);
  console.log(
    JSON.stringify({
      initial,
      observations: [...cases, both],
      results,
      priorScope: prior.scope.length,
      priorCoverage: prior.valid,
    })
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
