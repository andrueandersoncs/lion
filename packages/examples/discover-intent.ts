/** Reconstruct DEC-AUDIT-FACTORY-004 in memory. No live policy or intent writes. */
import type { MakeTrueProblem } from "@lionlang/core";
import {
  answerIntent,
  classifyChangeRisk,
  discoverIntent,
  isProtectedPath,
  openIntentDatabase,
} from "@lionlang/factory";

const { entries }: { entries: { spec: string; target: string }[] } =
  await Bun.file(
    new URL("../../policy/spec-targets.json", import.meta.url)
  ).json();
const mapped = entries
  .filter(({ target }) => isProtectedPath(target))
  .map(({ spec }) => spec);
const future = "specs/new-area/new-kernel.lion.json";
if (!mapped.length || mapped.includes(future)) {
  throw new Error("Expected mapped sources and one unmapped candidate");
}
const domain = "spec-review";
const problem: MakeTrueProblem = {
  revision: "before-policy-choice",
  program: [
    "begin",
    ["relation", "mapped", ["path"]],
    ["relation", "policy", ["name"]],
    ["relation", "review", ["path"]],
    ["relation", "candidate", ["path"]],
    ["fact", ...mapped.map((path) => ["mapped", path]), ["candidate", future]],
    [
      "rule",
      ["review", "?path"],
      ["policy", "mapped-only"],
      ["mapped", "?path"],
    ],
    ["rule", ["review", "?path"], ["policy", "all-specs"], ["mapped", "?path"]],
    [
      "rule",
      ["review", "?path"],
      ["policy", "all-specs"],
      ["candidate", "?path"],
    ],
  ],
  goal: ["forall", ["?p"], ["implies", ["mapped", "?p"], ["review", "?p"]]],
  actions: ["mapped-only", "all-specs"].map((id) => ({
    id,
    cost: 1,
    edit: ["fact", ["policy", id]],
  })),
  preserve: [],
  observe: [["review", future]],
  budget: 5,
};
const db = await openIntentDatabase();
const comparison = await discoverIntent(db, domain, problem);
if (comparison.status !== "question") {
  throw new Error("Expected two equally cheap review policies");
}
const { question, first, alternative } = comparison;
console.log(
  "Should a new spec require review before it appears in the target map?",
  question.atom
);
for (const { proposal } of [first, alternative]) {
  console.log(
    proposal.witness?.steps[0]?.action.id,
    proposal.cost,
    proposal.witness?.steps[0]?.observed
  );
}
// Simulated human response for this isolated example only. The real decision
// was agent-inferred. Never use a prediction or an inferred choice as consent.
await answerIntent(db, domain, problem, {
  id: question.id,
  holds: true,
  excerpt: "Require review for new specs too.",
  locator: "simulation",
  session: {
    sessionId: "simulation",
    sourceTool: "factory",
    sourcePath: "packages/examples/discover-intent.ts",
    startedAt: new Date().toISOString(),
    cwd: ".",
    gitBranch: "simulation",
  },
});
const later = await discoverIntent(db, domain, {
  ...problem,
  revision: "after-policy-choice",
});
if (
  later.status !== "settled" ||
  later.first.proposal.witness?.steps[0]?.action.id !== "all-specs" ||
  classifyChangeRisk([future], 1) !== "high"
) {
  throw new Error("Saved answer disagrees with Factory");
}
console.log(
  "Fresh plan",
  later.status,
  "· all-specs · agrees with Factory on",
  future
);
