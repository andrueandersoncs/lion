import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const root = ".lion/proofs/agenda";
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" });
const log = `${root}/transcript.jsonl`;
const stored = readFileSync(log, "utf8");
const [header, ...checks] = stored.trim().split("\n").map(JSON.parse);
const { study, revision, table, results } = header;
equal(
  run("git", "rev-parse", `${revision}:packages/core/src`),
  run("git", "rev-parse", "HEAD:packages/core/src")
);
equal(
  run("git", "status", "--porcelain", "--", "packages/core/src", "bun.lock"),
  ""
);
equal(run("bun", `${root}/compare.mjs`), stored);
equal(checks.filter((x) => x.kind !== "order").length, 15);
const proof = JSON.parse(readFileSync(`${root}.lion.json`, "utf8"));
equal(
  proof.find((f) => f[0] === "fact"),
  [
    "fact",
    ["run", revision, log, createHash("sha256").update(stored).digest("hex")],
    ...["exact", "failed_siblings", "all_premises"].map((id) => [
      "orders",
      id,
      ...table[id],
    ]),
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
    answer: ["query", ["answer", "?q", "?value", "agenda_result"]],
    claim: [
      "query",
      ["claim", "agenda_result", "agenda_report", "?quote", "?data"],
    ],
    review: [
      "query",
      ["research_review", study, "agenda_result", "?learned", "?next"],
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
  readFileSync(".lion/research/behaviour/agenda.md", "utf8").includes(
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
  equal(row.chosen, "contrast");
}
// Independently recover the partitions from the measured accept counts.
const policies = ["exact", "failed_siblings", "all_premises"];
for (const [question, indices] of [
  ["failures", [0]],
  ["premises", [1]],
  ["contrast", [0, 1]],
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
  tests: checks.length,
  table,
  receipt: true,
});
