// From the Lion root with the pinned Bun dependencies and Lean 4.21.0.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const root = ".lion/proofs/branches";
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8", env });
const log = `${root}/transcript.jsonl`;
const stored = readFileSync(log, "utf8");
const [header, , shared, history] = stored.trim().split("\n").map(JSON.parse);
const { study, revision, table, results, controls, details } = header;
const targets = ["packages/core/src", "packages/ui/src", "bun.lock"];
for (const path of targets) {
  equal(
    run("git", "rev-parse", `${revision}:${path}`),
    run("git", "rev-parse", `HEAD:${path}`)
  );
}
equal(run("git", "status", "--porcelain", "--", ...targets), "");
equal(run("bun", `${root}/compare.mjs`), stored);
equal(details.first, {});
equal(details.histogram, [512, 1344, 896, 1344]);
equal(details.rootFalsePositives, 416);
equal(Object.keys(controls).length, 9);
ok(Object.values(controls).every((v) => v === true));
equal(history.b.cross, false);
equal(history.reverseCross, false);
equal(shared.left.assumptions, [
  ["gate", "u"],
  ["need", "u"],
]);
equal(shared.right.assumptions, shared.left.assumptions);
equal(
  shared.edited.map(({ why }) => why.rule[2][0]),
  ["left", "right"]
);
ok(run("lean", "--version").includes("version 4.21.0,"));
const path = `${root}/Branches.lean`;
const checked = run("lean", path);
ok(checked.includes("'Branches.second_iff' does not depend on any axioms"));
ok(
  checked.includes(
    "'Branches.order_law' depends on axioms: [propext, Classical.choice, Quot.sound]"
  )
);
const law = readFileSync(path, "utf8");
const bad = law.replace(
  "¬ SameOwners E V a b v ↔ Reach E V a v ∧",
  "¬ SameOwners E V a b v ↔ Reach E V a v ∨"
);
ok(bad !== law);
const rejected = spawnSync("lean", ["--stdin"], {
  env,
  encoding: "utf8",
  input: bad,
});
equal(rejected.status, 1);
ok(rejected.stdout.includes("unsolved goals"));
const policies = ["literal", "bag", "graph", "leaves"];
const proof = JSON.parse(readFileSync(`${root}.lion.json`, "utf8"));
equal(
  proof.find((f) => f[0] === "fact"),
  [
    "fact",
    ["run", revision, log, createHash("sha256").update(stored).digest("hex")],
    ...policies.map((id) => ["agrees", id, ...table[id]]),
  ]
);
equal(evalLionSync(proof), {
  verified: true,
  vacuous: false,
  otherClaim: false,
  missing: false,
  tie: false,
  stale: false,
});
const database = await openProjectDatabase("factory/project.json");
const audit = await evalLion(
  {
    agenda: [
      "query",
      ["research_agenda", study, "?id", "?_", "?chosen", "?_", "?worst"],
    ],
    groups: [
      "query",
      ["research_partition", study, "?id", "?outcome", "?models"],
    ],
    forecast: ["query", ["predicts", study, "?q", "?value"]],
    answer: ["query", ["answer", "?q", "?value", "branch_result"]],
    claim: [
      "query",
      ["claim", "branch_result", "branch_report", "?quote", "?data"],
    ],
    review: [
      "query",
      ["research_review", study, "branch_result", "?learned", "?next"],
    ],
    missing: ["query", ["project_undefined", "?missing"]],
  },
  { database }
);
equal(audit.missing, []);
equal(audit.review.length, 1);
equal(audit.claim.length, 1);
equal(audit.claim[0].data, results);
ok(
  readFileSync(".lion/research/behaviour/branches.md", "utf8").includes(
    audit.claim[0].quote
  )
);
const expected = Object.entries(results).map(([metric, value]) => ({
  q: { experiment: study, metric },
  value,
}));
for (const rows of [audit.forecast, audit.answer]) {
  equal(rows.length, expected.length);
  equal(new Set(rows), new Set(expected));
}
equal(audit.agenda.length, 5);
for (const row of audit.agenda) {
  equal(row.chosen, "joint");
}
// Independently recover the partitions from the measured comparisons.
for (const [question, indices] of [
  ["finished", [0]],
  ["sharing", [1]],
  ["identity", [2]],
  ["joint", [0, 1, 2]],
]) {
  const groups = audit.groups
    .filter((g) => g.id === question)
    .map((g) => g.models);
  equal(groups.flat().sort(), [...policies].sort());
  for (const a of policies) {
    for (const b of policies) {
      equal(
        groups.some((g) => g.includes(a) && g.includes(b)),
        indices.every((i) => table[a][i] === table[b][i])
      );
    }
  }
  equal(
    audit.agenda.find((q) => q.id === question).worst,
    Math.max(...groups.map((g) => g.length))
  );
}
console.log({
  study,
  candidates: audit.agenda.length,
  forecasts: expected.length,
  pairs: results.programPairs,
  controls: Object.keys(controls).length,
  lean: true,
  table,
  receipt: true,
});
