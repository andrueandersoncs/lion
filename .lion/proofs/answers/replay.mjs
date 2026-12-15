// ANS.1 compares specifications independently of proof search or answer order.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const dir = ".lion/proofs/answers";
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const read = (file) => readFileSync(file, "utf8");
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
const law = `${dir}/Answers.lean`;
const program = `${dir}.lion.json`;
ok(run("lean", "--version").includes("version 4.21.0,"));
const checked = run("lean", law).trim().split("\n");
ok(checked[0].endsWith("[propext, Classical.choice, Quot.sound]"));
equal(
  checked.slice(1),
  ["compose", "exact_iff"].map(
    (name) => `'Answers.${name}' does not depend on any axioms`
  )
);
const wrong = read(law).replace(
  "q w = q v → r w = r v",
  "r w = r v → q w = q v"
);
ok(wrong !== read(law));
const rejected = spawnSync("lean", ["--stdin"], {
  input: wrong,
  env,
  encoding: "utf8",
});
equal(rejected.status, 1);
ok(rejected.stdout.includes("type mismatch"));
const answer = evalLionSync(JSON.parse(read(program)));
const { verified, vacuous, swapped, resolved, translations, answers } = answer;
equal([verified, vacuous, swapped], [true, false, false]);
const from = (q, r) => translations.some((t) => t.from === q && t.to === r);
const group = (i) =>
  ["truth", "all", "one"].map((name) =>
    resolved.some((t) => t.group === i && t.q === name)
  );
const results = {
  aloneEither: group("aloneEither"),
  aliceCertain: group("aliceCertain"),
  truthToOne: from("truth", "one"),
  oneToTruth: from("one", "truth"),
  oneToAll: from("one", "all"),
  allToOne: from("all", "one"),
  oneToMinimum: from("one", "minimum"),
  allToMinimum: from("all", "minimum"),
  minimumToAll: from("minimum", "all"),
  truthToUnpriced: from("truth", "unpriced"),
};

// Independently enumerate all nonempty information sets via intersections.
// State masks 1, 2, 3 denote Alice alone, Bob alone and both.
const tables = {
  truth: [["yes"], ["yes"], ["yes"]],
  one: [["Alice"], ["Bob"], ["Alice", "Bob"]],
  all: [["A"], ["B"], ["AB"]],
  minimum: [["A"], ["B"], ["AB"]],
  unpriced: [["A", "AB"], ["B", "AB"], ["AB"]],
};
const tasks = Object.keys(tables);
const expected = tasks.flatMap((q) =>
  tables[q].flatMap((row, i) =>
    row.map((reply) => ({ world: ["a", "b", "ab"][i], q, reply }))
  )
);
equal(new Set(answers), new Set(expected));
equal(answers.length, expected.length);
const sets = [1, 2, 3, 4, 5, 6, 7];
function resolves(q, mask) {
  const [first, ...rest] = tables[q].filter((_, i) => mask & (1 << i));
  return first.some((a) => rest.every((row) => row.includes(a)));
}
for (const q of tasks) {
  for (const r of tasks) {
    equal(
      from(q, r),
      sets.every((s) => !resolves(q, s) || resolves(r, s))
    );
  }
}
const study = "ANS.1";
const inputs = Object.fromEntries(
  [law, program, `${dir}/replay.mjs`, "bun.lock"].map((p) => [
    p,
    createHash("sha256").update(read(p)).digest("hex"),
  ])
);
const transcript = `${JSON.stringify({ study, revision, inputs, results, checked, answer })}\n`;
if (process.argv.includes("--emit")) {
  process.stdout.write(transcript);
} else {
  equal(read(`${dir}/transcript.jsonl`), transcript);
  const database = await openProjectDatabase("factory/project.json");
  const audit = await evalLion(
    {
      missing: ["query", ["project_undefined", "?id"]],
      forecast: ["query", ["predicts", study, "?q", "?value"]],
      observed: ["query", ["answer", "?q", "?value", "answer_result"]],
      claim: [
        "query",
        ["claim", "answer_result", "answer_scope", "?quote", "?facts"],
      ],
      agenda: [
        "query",
        ["research_agenda", study, "?id", "?_", "?chosen", "?_", "?worst"],
      ],
      review: [
        "query",
        ["research_review", study, "answer_result", "?learned", "?next"],
      ],
      goal: [
        "query",
        [
          "project_link",
          ["quote", "goal"],
          "UNIFY.1",
          ["quote", "research"],
          "ANS.result",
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
    read(".lion/research/behaviour/answers.md").includes(audit.claim[0].quote)
  );
  const metrics = Object.entries(results).map(([metric, value]) => ({
    q: { experiment: study, metric },
    value,
  }));
  for (const rows of [audit.forecast, audit.observed]) {
    equal(rows.length, metrics.length);
    equal(new Set(rows), new Set(metrics));
  }
  equal(audit.agenda.length, 5);
  for (const row of audit.agenda) {
    equal(row.chosen, "both");
  }
  for (const [id, worst] of [
    ["different", 2],
    ["shared", 2],
    ["both", 1],
  ]) {
    equal(audit.agenda.find((row) => row.id === id).worst, worst);
  }
  console.log({
    study,
    forecasts: metrics.length,
    questions: tasks.length,
    comparisons: tasks.length ** 2,
    sets: sets.length,
    verified,
    checked,
  });
}
