// bun .lion/proofs/framing/replay.mjs after building Factory. All answers are simulations.
import {
  strictEqual as eq,
  ok,
  deepStrictEqual as same,
} from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evalLion } from "@lionlang/core";
import {
  classifyChangeRisk,
  isProtectedPath,
  openIntentDatabase,
} from "@lionlang/factory";
import { intentTopic } from "../../../packages/factory/src/discover-intent.ts";
import {
  resolveBrief,
  saveBrief,
} from "../../../packages/factory/src/intent-brief.ts";

const input = "factory/intent/intent-db.json";
const initial = readFileSync(input);
const model = await Bun.file(
  join(import.meta.dirname, "policy.lion.json")
).json();
const domain = "automatic-signoff";
const choices = [
  {
    name: "Count only",
    benefit: "Simple",
    tradeoff: "Misses a single sensitive file",
  },
  {
    name: "Protected paths only",
    benefit: "Captures small kernel edits",
    tradeoff: "Misses large changes to ordinary paths",
  },
  {
    name: "Either signal",
    benefit: "Covers both risks",
    tradeoff: "More escalations",
  },
];
const binding = choices.map(({ name }, i) => {
  const atom = ["policy_choice", name];
  return [
    "binding",
    ["count", "paths", "either"][i],
    JSON.stringify(atom),
    intentTopic(`policy/${domain}`, atom),
  ];
});
const paths = (n) => Array.from({ length: n }, (_, i) => `notes/${i}.txt`);
const samples = (k) =>
  [
    ["note", paths(1)],
    ["kernel", ["specs/new-area/new-kernel.lion.json"]],
    ["large", paths(k + 1)],
  ].map(([name, files]) => [
    "sample",
    name,
    files.length,
    files.some(isProtectedPath),
    k,
    classifyChangeRisk(files, k) === "high",
  ]);
const evidence = {
  session: {
    sessionId: "simulation",
    sourceTool: "factory",
    sourcePath: "framing-fixture",
    cwd: ".",
    gitBranch: "simulation",
    startedAt: "2026-12-13T00:00:00Z",
  },
  locator: "simulated-turn",
};
const scratch = mkdtempSync(join(tmpdir(), "lion-frame-"));
const fixture = (name) => {
  const path = join(scratch, name);
  copyFileSync(input, path);
  return path;
};
const apply = async (
  path,
  option,
  question,
  scope = domain,
  options = choices
) => {
  const brief = {
    domain: scope,
    question,
    context: "Select a rule for automatic signoff.",
    current: "The classifier checks both signals.",
    options,
    evidence:
      "One note is low risk, one kernel change and 13 notes are high at a limit of 12.",
    recommendation: options.at(-1).name,
    rationale: "Cover protected paths and limit the scope of automation.",
    reversibility: "Disable this record and check a fresh proposal.",
  };
  const view = await resolveBrief(path, brief, "simulated-signoff");
  const after = await saveBrief(
    path,
    brief,
    "simulated-signoff",
    { decision: "answer", id: view.id, option },
    evidence,
    () => true
  );
  eq(after.selected, options[option - 1].name);
};
const run = async (path, rows = samples(12), mutate = () => {}) => {
  const db = await openIntentDatabase(path);
  ok((await db.verify()).ok);
  const program = structuredClone(model);
  program.splice(
    program.findIndex((r) => r[0] === "rule"),
    0,
    ["fact", ...binding, ...rows]
  );
  mutate(program);
  return evalLion(program, { database: db.database });
};
const output = {};
try {
  const baseline = await run(input);
  same(baseline.fits, ["either"]);
  eq(baseline.explained, true);
  eq(baseline.guard, true);
  eq(baseline.safe, true);
  eq(baseline.permitted, false);
  same(baseline.countCounterexample, [{ low: "note", high: "kernel" }]);
  same(baseline.pathCounterexample, [{ low: "note", high: "large" }]);
  eq(baseline.evidence.length, 0);
  eq(baseline.needsPolicy, true);
  eq(baseline.candidates.length, 3);
  same(
    baseline.cases
      .map((r) => [r.id, r.files, r.protected, r.limit, r.high])
      .sort(),
    [
      ["kernel", 1, true, 12, true],
      ["large", 13, false, 12, true],
      ["note", 1, false, 12, false],
    ]
  );
  ok(baseline.question.includes("another criterion"));
  output.observed = baseline;
  const both = fixture("either.json");
  await apply(both, 3, baseline.question);
  const granted = await run(both);
  eq(granted.permitted, true);
  eq(granted.needsPolicy, false);
  ok(granted.question.includes("maximum"));
  same(granted.thresholdContext, [
    { p: "either", id: granted.evidence[0].id, x: "large" },
  ]);
  output.simulated = granted;
  const pathsOnly = fixture("paths.json");
  await apply(pathsOnly, 2, baseline.question);
  const declined = await run(pathsOnly);
  eq(declined.evidence[0].p, "paths");
  eq(declined.question, null);
  const conflict = fixture("conflict.json");
  copyFileSync(both, conflict);
  const db = await openIntentDatabase(conflict);
  await db.recordIntent(
    evidence.session,
    {
      topic: binding[1][3],
      component: `policy/${domain}`,
      polarity: "must",
      scope: "general",
      sessionId: evidence.session.sessionId,
      recordedAt: evidence.session.startedAt,
      sourceFile: evidence.session.sourcePath,
      sourceKind: "user_explicit",
      revision: db.database.revision,
      locator: "second-simulation",
      excerpt: "Protected paths only",
      statement: "simulation of concurrent intent",
      tags: ["plan/make-true"],
    },
    { ruleId: binding[1][2], mechanism: "plan/make-true" }
  );
  db.saveToFile(conflict);
  const ambiguous = await run(conflict);
  eq(ambiguous.evidence.length, 2);
  eq(ambiguous.question, null);
  eq(ambiguous.needsPolicy, false);
  const count = fixture("count.json");
  await apply(count, 1, baseline.question);
  const countResult = await run(count);
  eq(countResult.permitted, true);
  const lackedWitness = await run(both, samples(12).slice(0, 2));
  eq(lackedWitness.permitted, false);
  eq(lackedWitness.explained, false);
  const unknown = await run(both, samples(12), (program) => {
    const facts = program.find((r) => r[0] === "fact" && r[1][0] === "binding");
    facts.splice(3, 1);
  });
  eq(unknown.question, null);
  eq(unknown.needsPolicy, false);
  eq(unknown.unresolved.length, 1);
  const noGuard = fixture("missing-guard.json");
  copyFileSync(both, noGuard);
  const guard = await openIntentDatabase(noGuard);
  await guard.disableIntent(baseline.governing[0].id);
  guard.saveToFile(noGuard);
  const guardMissing = await run(noGuard);
  eq(guardMissing.permitted, false);
  eq(guardMissing.question, null);
  const known = fixture("limit.json");
  copyFileSync(both, known);
  await apply(known, 2, granted.question, `${domain}/file-limit`, [
    { name: "12", benefit: "Smaller scope", tradeoff: "More escalations" },
    { name: "13", benefit: "Fewer escalations", tradeoff: "Larger scope" },
  ]);
  const done = await run(known);
  eq(done.question, null);
  eq(done.existingLimit.length, 1);
  // Independently check the semantic witness against the runtime and vary the threshold.
  const limits = Array.from({ length: 16 }, (_, i) => i + 1);
  for (const k of limits) {
    const result = await run(both, samples(k));
    ok(result.explained && result.permitted);
    eq(result.thresholdContext[0].x, "large");
    const files = paths(k + 1);
    eq(classifyChangeRisk(files, k), "high");
    eq(classifyChangeRisk(files, k + 1), "low");
  }
  output.limits = limits;
  const revoked = await openIntentDatabase(both);
  await revoked.disableIntent(granted.evidence[0].id);
  revoked.saveToFile(both);
  const reset = await run(both);
  eq(reset.permitted, false);
  eq(reset.question, baseline.question);
  const mutant = await run(input, samples(12), (program) => {
    const rule = program.find((r) => r[0] === "rule" && r[1][0] === "ready");
    rule.splice(
      2,
      rule.length - 2,
      ["matches", "?p"],
      ["=", "?i", "invented"],
      ["sensitive", "?p", "?x", "?_", "?_"]
    );
  });
  ok(mutant.thresholdContext.length > 0);
  eq(mutant.safe, false);
  eq(mutant.question, null);
  output.controls = {
    conflict: ambiguous.permitted,
    pathsOnly: declined.permitted,
    countOnly: countResult.permitted,
    missingWitness: lackedWitness.permitted,
    unknownRule: unknown.permitted,
    missingGuard: guardMissing.permitted,
    limitAlreadyChosen: done.permitted,
    disabled: reset.permitted,
    mutantDetected: !mutant.safe,
  };
  same(readFileSync(input), initial);
  console.log(JSON.stringify(output));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
