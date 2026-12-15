import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { check, grants } from "./check.mjs";

const base = ".lion/proofs/learning";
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
const law = `${base}/Step.lean`;
const model = `${base}.lion.json`;
ok(run("lean", "--version").includes("version 4.21.0,"));
const checked = run("lean", law).trim().split("\n");
equal(checked, [
  "'Step.policy_iff' depends on axioms: [propext, Classical.choice, Quot.sound]",
  "'Step.seq_iff' does not depend on any axioms",
  "'Step.read_iff' does not depend on any axioms",
]);
const mutant = read(law).replace("(∀ o v, T w o v → Enabled U v) ∧", "True ∧");
ok(mutant !== read(law));
const rejection = spawnSync("lean", ["--stdin"], {
  input: mutant,
  env,
  encoding: "utf8",
});
equal(rejection.status, 1);
ok(rejection.stdout.includes("type mismatch"));
const answer = evalLionSync(JSON.parse(read(model)));
const grant = grants(answer);
const results = { ...grant.results, ...check() };
const study = "STEP.1";
const inputs = Object.fromEntries(
  [law, model, `${base}/check.mjs`, `${base}/replay.mjs`, "bun.lock"].map(
    (p) => [p, createHash("sha256").update(read(p)).digest("hex")]
  )
);
const log = `${JSON.stringify({ study, revision, inputs, results, policy: grant.policy, answer, checked })}\n`;
if (process.argv.includes("--emit")) {
  process.stdout.write(log);
} else {
  equal(log, read(`${base}/transcript.jsonl`));
  const database = await openProjectDatabase("factory/project.json");
  const audit = await evalLion(
    {
      missing: ["query", ["project_undefined", "?id"]],
      forecasts: ["query", ["predicts", study, "?q", "?value"]],
      answers: ["query", ["answer", "?q", "?value", "learn_result"]],
      claim: [
        "query",
        ["claim", "learn_result", "learn_report", "?quote", "?facts"],
      ],
      agenda: [
        "query",
        ["research_agenda", study, "?id", "?_", "?chosen", "?_", "?worst"],
      ],
      groups: ["query", ["research_partition", study, "?id", "?_", "?models"]],
      review: [
        "query",
        ["research_review", study, "learn_result", "?learned", "?next"],
      ],
      goal: [
        "query",
        [
          "project_link",
          ["quote", "goal"],
          "UNIFY.1",
          ["quote", "research"],
          "STEP.result",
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
    read(".lion/research/behaviour/learning.md").includes(audit.claim[0].quote)
  );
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
    equal(row.chosen, "both");
  }
  for (const [id, indices] of [
    ["reveal", [0]],
    ["hide", [1]],
    ["both", [0, 1]],
  ]) {
    const values = Object.groupBy(Object.keys(grant.policy), (k) =>
      JSON.stringify(indices.map((i) => grant.policy[k][i]))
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
