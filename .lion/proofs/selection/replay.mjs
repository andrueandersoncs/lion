import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { controls, plans, sweep, trial } from "./check.mjs";

const base = ".lion/proofs/selection";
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
const law = `${base}/Selection.lean`;
const model = `${base}.lion.json`;
ok(run("lean", "--version").includes("version 4.21.0,"));
const checked = run("lean", law).trim().split("\n");

equal(checked, [
  "'Selection.budgets_iff' does not depend on any axioms",
  "'Selection.singleton_iff' depends on axioms: [propext, Quot.sound]",
  "'Selection.coverage_iff' depends on axioms: [propext, Classical.choice, Quot.sound]",
  "'Selection.profile_iff' depends on axioms: [propext, Classical.choice, Quot.sound]",
]);
const mutant = read(law).replaceAll("p z ∧ q z", "p z ∨ q z");
ok(mutant !== read(law));
const rejection = spawnSync("lean", ["--stdin"], {
  input: mutant,
  env,
  encoding: "utf8",
});
equal(rejection.status, 1);
ok(rejection.stdout.includes("invalid constructor"));
const program = JSON.parse(read(model));
const answer = evalLionSync(program);
equal(answer, {
  verified: true,
  vacuous: false,
  wrongClaim: false,
  independent: [{ p: "inherit", q: "individual" }],
  shared: [],
  one: [{ p: "direct" }],
  restore: [{ p: "direct" }],
  lose: [],
});

// Match each Lion row against the actual three witnesses and their observer order.
const history = ".lion/proofs/intent-trial/transcript.jsonl";
const setup = ".lion/proofs/intent-trial/priority.mjs";
const receipt = read(history).trim().split("\n").map(JSON.parse);
equal(
  receipt[1].script,
  createHash("sha256").update(read(setup)).digest("hex")
);
equal(receipt[1].exit, 0);
ok(read(setup).includes("observe: [future, inherit, base.goal]"));
const row = receipt[13].rows[0];
const options = [
  ["individual", "Assign release role", row.high],
  ["direct", "Direct grant", row.actual.alternative],
  ["inherit", "Inherit release", row.actual.first],
].map(([id, action, proposal]) => {
  equal(proposal.actions, ["Lift suspension", action]);
  const [future, inherits, success] = proposal.observed;
  equal(success, true);
  return [id, proposal.cost, future, inherits];
});
equal(
  program[3].slice(1, 4),
  options.map((r) => ["plan", ...r])
);
const { table, subsets, results: comparisons } = trial(plans(options));
const { results: checks, counts } = sweep();
const results = {
  ...comparisons,
  sharedPair: answer.shared.length > 0,
  independentPair: answer.independent.length > 0,
  ...checks,
  ...controls(),
};
const study = "SELECT.1";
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
const log = `${JSON.stringify({ study, revision, inputs, results, table, subsets, counts, options, answer, checked })}\n`;
if (process.argv.includes("--emit")) {
  process.stdout.write(log);
} else {
  equal(log, read(`${base}/transcript.jsonl`));
  const database = await openProjectDatabase("factory/project.json");
  const audit = await evalLion(
    {
      missing: ["query", ["project_undefined", "?id"]],
      forecasts: ["query", ["predicts", study, "?q", "?value"]],
      answers: ["query", ["answer", "?q", "?value", "select_result"]],
      claim: [
        "query",
        ["claim", "select_result", "select_report", "?quote", "?facts"],
      ],
      agenda: [
        "query",
        ["research_agenda", study, "?id", "?_", "?chosen", "?_", "?worst"],
      ],
      groups: ["query", ["research_partition", study, "?id", "?_", "?models"]],
      review: [
        "query",
        ["research_review", study, "select_result", "?learned", "?next"],
      ],
      goal: [
        "query",
        [
          "project_link",
          ["quote", "goal"],
          "UNIFY.1",
          ["quote", "research"],
          "SELECT.result",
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
  ok(
    read(".lion/research/behaviour/selection.md").includes(audit.claim[0].quote)
  );
  const expected = Object.entries(results).map(([metric, value]) => ({
    q: { experiment: study, metric },
    value,
  }));
  for (const rows of [audit.forecasts, audit.answers]) {
    equal(rows.length, expected.length);
    equal(new Set(rows), new Set(expected));
  }
  equal(audit.agenda.length, 5);
  for (const row of audit.agenda) {
    equal(row.chosen, "joint");
  }
  for (const [id, indices] of [
    ["direct", [0]],
    ["pair", [1]],
    ["joint", [0, 1]],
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
