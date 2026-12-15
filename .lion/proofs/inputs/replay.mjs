// Run from the repository root with Lean 4.21.0. Check archived evidence
// against fresh executions without rewriting the saved inputs or results.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const dir = ".lion/proofs/inputs";
const read = (p) => readFileSync(p, "utf8");
const json = (name) => JSON.parse(read(`${dir}/${name}.json`));
const hash = (s) => createHash("sha256").update(s).digest("hex");
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { env, encoding: "utf8" });
const transcript = read(`${dir}/transcript.jsonl`);
const [inputs, ...logs] = transcript.trim().split("\n").map(JSON.parse);
const { revision, tree, hashes } = inputs;
equal(revision, json("protocol").revision);
for (const ref of [revision, "HEAD"]) {
  equal(run("git", "rev-parse", `${ref}:packages/core/src`).trim(), tree);
}
equal(
  run(
    "git",
    "status",
    "--porcelain",
    "--",
    "packages/core/src",
    "bun.lock",
    "packages/core/tsconfig.json"
  ),
  ""
);
for (const [path, digest] of Object.entries(hashes)) {
  equal(hash(read(path)), digest, path);
}
const files = [
  "choices",
  "scope",
  "repair",
  "views",
  "placement",
  "frontier",
  "bindings",
  "projection",
  "distribution",
  "law",
];
equal(
  logs.map((row) => row.file),
  files
);
ok(run("lean", "--version").includes("version 4.21.0,"));
const lean = read(`${dir}/Bindings.lean`);
for (const [before, after] of [
  ["∃ y, r w x y ∧ p y", "∃ y, r w x y ∧ True"],
  ["p y && q y", "p y || q y"],
  ["→ reach ∧ candidates x := by", "→ reach := by"],
]) {
  const mutant = lean.replace(before, after);
  ok(mutant !== lean);
  const rejected = spawnSync("lean", ["--stdin"], {
    env,
    input: mutant,
    encoding: "utf8",
  });
  equal(rejected.status, 1);
  ok(rejected.stdout.includes("error:"), rejected.stdout);
}
const measures = [],
  expected = [];
for (const [i, { file, command, path, exit, digest }] of logs.entries()) {
  const law = file === "law";
  const cmd = law ? "lean" : "bun";
  const arg = law ? `${dir}/Bindings.lean` : `${dir}/${file}.mjs`;
  equal(command, `${cmd} ${arg}`);
  equal(path, `${dir}/${file}.${law ? "txt" : "jsonl"}`);
  equal(exit, 0);
  equal(hash(read(path)), digest, path);
  const raw = run(cmd, arg);
  equal(hash(raw), digest, file);
  if (law) {
    ok(!raw.includes("sorryAx"));
    equal(raw.trim().split("\n").length, 15);
    continue;
  }
  const summary = JSON.parse(raw.split("\n")[0]);
  const plan = json(
    { choices: "protocol", scope: "replay-scope" }[file] ?? file
  );
  equal(Object.keys(summary).sort(), Object.keys(plan.predictions).sort());
  for (const [metric, v] of Object.entries(summary)) {
    measures.push(["input_measure", file, metric, v]);
    expected.push({
      id: `INPUT.${i + 1}`,
      q: { experiment: plan.study, metric },
      p: plan.predictions[metric],
      v,
      c: `input_${file}_test`,
    });
  }
  console.log(file, "matched");
}
const receipt = JSON.parse(read(`${dir}.lion.json`));
const stamp = [
  "input_revision",
  revision,
  `${dir}/transcript.jsonl`,
  hash(transcript),
];
equal(
  receipt.find((x) => x[0] === "fact"),
  ["fact", stamp, ...measures]
);
equal(
  receipt.find((x) => x[0] === "rule"),
  ["rule", ["checked_inputs", "2026-12-15"], stamp, ...measures]
);
const result = evalLionSync(receipt);
equal(result, {
  verified: true,
  vacuous: false,
  wrongClaim: false,
  omitted: false,
  changed: false,
  stale: false,
});
const one = [{ x: "u" }];
equal(evalLionSync(json("example")), {
  known: one,
  waiting: [{}],
  guarded: one,
});
equal(evalLionSync(json("witness")), {
  shared: ["u"],
  separate: ["u", "u"],
  sharedQuery: one,
  separateQuery: one,
});
equal(evalLionSync(json("rules")), {
  before: ["u"],
  valid: true,
  rule: ["u"],
  direct: ["v"],
});
equal(evalLionSync(json("matches")), {
  answers: one,
  matches: [
    { x: "u", y: "u" },
    { x: "u", y: "v" },
  ],
  values: ["u", "u"],
  throughRule: ["u"],
});
const database = await openProjectDatabase("factory/project.json");
const audit = await evalLion(
  {
    missing: ["query", ["project_undefined", "?id"]],
    forecasts: [
      "query",
      [
        "and",
        ["predicts", "?id", "?q", "?p"],
        ["string/startsWith", "?id", "INPUT."],
      ],
    ],
    actual: [
      "query",
      [
        "and",
        ["answer", "?q", "?v", "?c"],
        ["string/startsWith", "?c", "input_"],
      ],
    ],
    links: [
      "query",
      [
        "project_link",
        ["quote", "research"],
        "INPUT.result",
        ["quote", "research"],
        "?target",
      ],
    ],
    claims: ["query", ["claim", "?id", "input_argument", "?quote", "?values"]],
  },
  { database }
);
equal(audit.missing, []);
equal(audit.forecasts.length, 91);
equal(audit.actual.length, 91);
equal(expected.length, 91);
equal(audit.claims.length, 9);
for (const t of [
  "MATH.result",
  "CONTEXT.result",
  "CONTEXT.timing",
  "READER.result",
  "input_laws",
  "input_receipt",
  "INPUT.maintenance",
]) {
  ok(audit.links.some((l) => l.target === t));
}
const report = read(".lion/research/behaviour/inputs.md");
for (const { id, q, p, v, c } of expected) {
  equal(
    audit.forecasts.filter((r) => r.id === id && r.q.metric === q.metric),
    [{ id, q, p }]
  );
  equal(
    audit.actual.filter((r) => r.c === c && r.q.metric === q.metric),
    [{ q, v, c }]
  );
  const claim = audit.claims.find((r) => r.id === c);
  equal(claim.values[q.metric], v);
  ok(report.includes(claim.quote), claim.quote);
  ok(audit.links.some((l) => l.target === c));
}
const misses = expected
  .filter((r) => r.p !== r.v)
  .map((r) => [r.q.metric, r.p, r.v]);
equal(misses.length, 8);
console.log({ result, comparisons: expected.length, misses });
