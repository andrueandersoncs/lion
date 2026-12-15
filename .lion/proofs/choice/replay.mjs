import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { policies, setters, sweep } from "./check.mjs";

const base = ".lion/proofs/choice";
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const read = (path) => readFileSync(path, "utf8");
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8", env });
const revision = "081721ec48e9253b2f1f0053904eb6c1df39e9e1";
for (const path of ["packages/core/src", "bun.lock"]) {
  equal(
    run("git", "rev-parse", `${revision}:${path}`),
    run("git", "rev-parse", `HEAD:${path}`)
  );
  equal(run("git", "status", "--porcelain", "--", path), "");
}
const law = `${base}/Preserve.lean`;
const model = `${base}.lion.json`;
ok(run("lean", "--version").includes("version 4.21.0,"));
const checked = run("lean", law).trim().split("\n");

equal(checked, [
  "'Preserve.least_iff' does not depend on any axioms",
  "'Preserve.transport_iff' does not depend on any axioms",
  "'Preserve.incomparable' depends on axioms: [propext, Classical.choice, Quot.sound]",
  "'Preserve.no_fixed_choice' does not depend on any axioms",
]);
const mutant = read(law).replace(
  "∀ y, C y → Changed Q s y i",
  "∃ y, C y ∧ Changed Q s y i"
);
ok(mutant !== read(law));
const rejection = spawnSync("lean", ["--stdin"], {
  input: mutant,
  env,
  encoding: "utf8",
});
equal(rejection.status, 1);
ok(rejection.stdout.includes("type mismatch"));
const answer = evalLionSync(JSON.parse(read(model)));

const {
  verified,
  vacuous,
  wrongClaim,
  least,
  forced,
  conflicts,
  withoutBob,
  hardConstraint,
} = answer;
equal([verified, vacuous, wrongClaim], [true, false, false]);
equal(least, [
  { c: "people", x: "AB" },
  { c: "encoding", x: "A" },
]);
equal(
  forced,
  ["people", "encoding", "together"].map((c) => ({ c, q: "Alice" }))
);
equal(conflicts, [{ c: "together" }, { c: "trade" }]);
equal(withoutBob, []);
equal(hardConstraint, [{ x: "AB" }]);

// Read the existing scenario's historical receipt, without applying a change.
const history = ".lion/proofs/intent-trial/review.log";
const setup = ".lion/proofs/intent-trial/priority.mjs";
const lines = read(history).split("\n").slice(46, 50);
equal(
  lines[0],
  "All three plans lift the suspension and let Bo deploy. Each costs 2."
);
const future = lines.slice(1).map((line) => line.split("   ").slice(0, 2));
equal(
  future,
  ["Inherit release", "Direct grant", "Assign release role"].map((name, i) => [
    `Lift suspension + ${name}`,
    `Future contractor can deploy = ${i !== 2}`,
  ])
);
const { totals, survivors } = setters();
const { results: outcomes, table } = policies();
const { results: checks, histogram } = sweep();
const results = { ...totals, ...outcomes, ...checks };
const study = "CHOICE.1";
const inputs = Object.fromEntries(
  [
    law,
    model,
    history,
    setup,
    `${base}/check.mjs`,
    `${base}/replay.mjs`,
    "bun.lock",
  ].map((p) => [p, createHash("sha256").update(read(p)).digest("hex")])
);
const log = `${JSON.stringify({ study, revision, inputs, results, table, survivors, histogram, future, answer, checked })}\n`;
if (process.argv.includes("--emit")) {
  process.stdout.write(log);
} else {
  equal(log, read(`${base}/transcript.jsonl`));
  const database = await openProjectDatabase("factory/project.json");
  const audit = await evalLion(
    {
      missing: ["query", ["project_undefined", "?id"]],
      forecasts: ["query", ["predicts", study, "?q", "?value"]],
      answers: ["query", ["answer", "?q", "?value", "choice_result"]],
      claim: [
        "query",
        ["claim", "choice_result", "choice_report", "?quote", "?facts"],
      ],
      agenda: [
        "query",
        ["research_agenda", study, "?id", "?_", "?chosen", "?_", "?worst"],
      ],
      groups: ["query", ["research_partition", study, "?id", "?_", "?models"]],
      review: [
        "query",
        ["research_review", study, "choice_result", "?learned", "?next"],
      ],
      goal: [
        "query",
        [
          "project_link",
          ["quote", "goal"],
          "UNIFY.1",
          ["quote", "research"],
          "CHOICE.result",
        ],
      ],
    },
    { database }
  );
  equal(audit.missing, []);
  equal(audit.review.length, 1);
  equal(audit.goal, [{}]);
  equal(audit.claim.length, 1);
  equal(audit.claim[0].facts, results);
  ok(read(".lion/research/behaviour/choice.md").includes(audit.claim[0].quote));
  const expected = Object.entries(results).map(([metric, value]) => ({
    q: { experiment: study, metric },
    value,
  }));
  for (const rows of [audit.forecasts, audit.answers]) {
    equal(rows.length, expected.length);
    equal(new Set(rows), new Set(expected));
  }
  equal(audit.agenda.length, 6);
  for (const row of audit.agenda) {
    equal(row.chosen, "joint");
  }
  for (const [id, indices] of [
    ["direct", [0]],
    ["recode", [1]],
    ["trade", [2]],
    ["joint", [1, 2]],
  ]) {
    const values = Object.groupBy(Object.keys(table), (k) =>
      JSON.stringify(indices.map((i) => table[k][i]))
    );
    const groups = audit.groups
      .filter((row) => row.id === id)
      .map((row) => new Set(row.models));
    equal(
      new Set(groups),
      new Set(Object.values(values).map((g) => new Set(g)))
    );
    equal(
      audit.agenda.find((row) => row.id === id).worst,
      Math.max(...groups.map((g) => g.size))
    );
  }
  console.log({
    study,
    forecasts: expected.length,
    results,
    verified: answer.verified,
    checked,
  });
}
