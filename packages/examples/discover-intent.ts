/**
 * Reconstruct DEC-AUDIT-FACTORY-004 in memory using migrated `@lionlang/factory`
 * (`discoverIntent`, `answerIntent`, `openIntentDatabase`) and `@lionlang/core`
 * (`findDistinguishingProbe`). No live policy or intent writes.
 */

import { findDistinguishingProbe, type Hypothesis } from "@lionlang/core";
import {
  answerIntent,
  classifyChangeRisk,
  discoverIntent,
  isProtectedPath,
  openIntentDatabase,
} from "@lionlang/factory";

type FactoryProblem = Parameters<typeof discoverIntent>[2];

const trackedKernelModules = [
  "packages/core/src/proof-kernel.ts",
  "packages/core/src/datalog.ts",
  "packages/core/src/temporal.ts",
  "packages/core/src/storage.ts",
];
const mapped = trackedKernelModules.filter((path) => isProtectedPath(path));
const future = "packages/core/src/new-checker.ts";
if (!mapped.length || mapped.includes(future)) {
  throw new Error("Expected protected kernel modules and one new candidate");
}

// 1. Active disambiguation via `@lionlang/core`'s Decision #10 minimax probe selector.
const hypotheses: readonly Hypothesis<string, string>[] = [
  {
    id: "mapped-only",
    predict: (probe) => (probe === future ? "skip-review" : "require-review"),
  },
  {
    id: "all-specs",
    predict: () => "require-review",
  },
];
const probeSelection = findDistinguishingProbe(
  hypotheses,
  [mapped[0] as string, future],
  []
);
if (
  probeSelection.status !== "probe" ||
  probeSelection.probe !== future ||
  probeSelection.worstCaseRemaining !== 1
) {
  throw new Error(
    "Expected active disambiguation to isolate the unmapped spec"
  );
}
console.log(
  "Active disambiguation probe:",
  probeSelection.probe,
  "separates",
  probeSelection.witnessPair
);

// 2. Full intent discovery & verified persistence via `@lionlang/factory`.
const domain = "spec-review";
const problem: FactoryProblem = {
  revision: "before-policy-choice",
  program: [
    "begin",
    ["rel", "mapped", ["quote", ["str"]]],
    ["rel", "policy", ["quote", ["str"]]],
    ["rel", "review", ["quote", ["str"]]],
    ["rel", "candidate", ["quote", ["str"]]],
    ["rel", "unreviewed_mapped", ["quote", ["str"]]],
    ["rel", "any_unreviewed", ["quote", ["int"]]],
    ["rel", "scope", ["quote", ["int"]]],
    ["rel", "all_mapped_reviewed", ["quote", ["int"]]],
    ["fact", "scope", 1],
    ...mapped.map((path) => ["fact", "mapped", ["quote", path]]),
    ["fact", "candidate", ["quote", future]],
    [
      "rule",
      "r-mapped-only",
      ["review", "?path"],
      ["policy", ["quote", "mapped-only"]],
      ["mapped", "?path"],
    ],
    [
      "rule",
      "r-all-mapped",
      ["review", "?path"],
      ["policy", ["quote", "all-specs"]],
      ["mapped", "?path"],
    ],
    [
      "rule",
      "r-all-candidate",
      ["review", "?path"],
      ["policy", ["quote", "all-specs"]],
      ["candidate", "?path"],
    ],
    [
      "rule",
      "r-unreviewed",
      ["unreviewed_mapped", "?path"],
      ["mapped", "?path"],
      ["not", ["review", "?path"]],
    ],
    [
      "rule",
      "r-any-unreviewed",
      ["any_unreviewed", 1],
      ["unreviewed_mapped", "?_"],
    ],
    [
      "rule",
      "r-all-covered",
      ["all_mapped_reviewed", "?s"],
      ["scope", "?s"],
      ["not", ["any_unreviewed", "?s"]],
    ],
  ],
  goal: ["all_mapped_reviewed", 1],
  actions: ["mapped-only", "all-specs"].map((id) => ({
    id,
    cost: 1,
    edit: ["fact", ["policy", id]] as const,
  })),
  preserve: [],
  observe: [["review", future]],
  budget: 16,
};

const db = await openIntentDatabase();
const comparison = await discoverIntent(db, domain, problem);
if (comparison.status !== "question") {
  throw new Error(
    `Expected two equally cheap review policies, got ${comparison.status}`
  );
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

// Simulated human response for this isolated example only.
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

const resolved = findDistinguishingProbe(
  hypotheses,
  [future],
  [{ probe: future, outcome: "require-review" }]
);
if (resolved.status !== "resolved" || resolved.winner.id !== "all-specs") {
  throw new Error("Expected active disambiguation to resolve to all-specs");
}

console.log(
  "Fresh plan",
  later.status,
  "· all-specs · agrees with Factory on",
  future
);
