// From the repository root. Requires Lean 4.21.0 in PATH or the temporary
// local toolchain. The saved receipts are immutable inputs, never overwritten.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const dir = ".lion/proofs/contexts";
const text = (file) => readFileSync(file, "utf8");
const json = (name) => JSON.parse(text(`${dir}/${name}.json`));
const hash = (s) => createHash("sha256").update(s).digest("hex");
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const run = (cmd, args) => execFileSync(cmd, args, { env, encoding: "utf8" });
const version = run("lean", ["--version"]);
ok(version.includes("version 4.21.0,"), version);
const lean = text(`${dir}/Context.lean`);
for (const [before, after] of [
  ["walk rest (m.step a w)", "walk rest w"],
  ["if wait then .later id else .now o", ".later id"],
]) {
  const mutant = lean.replace(before, after);
  ok(mutant !== lean);
  const rejected = spawnSync("lean", ["--stdin"], {
    env,
    input: mutant,
    encoding: "utf8",
  });
  equal(rejected.status, 1);
  ok(rejected.stdout.includes("error: unsolved goals"));
}
const revision = json("protocol").revision;
const transcript = text(`${dir}/transcript.jsonl`);
const rows = transcript.trim().split("\n").map(JSON.parse);
const [inputs, ...logs] = rows;
equal(inputs.revision, revision);
equal(
  run("git", ["rev-parse", `${revision}:packages/core/src`]).trim(),
  inputs.tree
);
equal(
  run("git", ["status", "--porcelain", "--", "packages/core/src", "bun.lock"]),
  ""
);
equal(run("git", ["rev-parse", "HEAD:packages/core/src"]).trim(), inputs.tree);
for (const [path, digest] of Object.entries(inputs.hashes)) {
  equal(hash(text(path)), digest, path);
}
equal(
  logs.map((l) => l.file),
  ["native", "timing"]
);
for (const { file, command, exit, digest } of logs) {
  equal(command, `bun ${dir}/${file}.mjs`);
  equal(exit, 0);
  equal(digest, hash(text(`${dir}/${file}.jsonl`)));
}
const receipt = JSON.parse(text(`${dir}.lion.json`));
const facts = receipt.find((f) => f[0] === "fact").slice(1);
equal(facts[0], [
  "context_revision",
  revision,
  `${dir}/transcript.jsonl`,
  hash(transcript),
]);
const measurements = logs.flatMap(({ file }) =>
  Object.entries(JSON.parse(text(`${dir}/${file}.jsonl`).split("\n")[0])).map(
    ([metric, v]) => ["context_measure", file, metric, v]
  )
);
equal(facts.slice(1), measurements);
const database = await openProjectDatabase("factory/project.json");
const audit = await evalLion(
  {
    missing: ["query", ["project_undefined", "?id"]],
    matched: [
      "query",
      [
        "and",
        ["predicts", "?id", "?q", "?p"],
        ["string/startsWith", "?id", "CONTEXT."],
        ["answer", "?q", "?v", "?c"],
      ],
    ],
    links: [
      "query",
      [
        "project_link",
        ["quote", "research"],
        "CONTEXT.result",
        ["quote", "research"],
        "?target",
      ],
    ],
  },
  { database }
);
equal(audit.missing, []);
for (const t of [
  "MATH.result",
  "TRACE.world",
  "context_theorems",
  "context_receipt",
]) {
  ok(audit.links.some((l) => l.target === t));
}
const mismatches = [];
for (const [i, name] of ["protocol", "timing", "correction"].entries()) {
  const { predictions } = json(name);
  const file = i === 1 ? "timing" : "native";
  const summary = JSON.parse(text(`${dir}/${file}.jsonl`).split("\n")[0]);
  const study = json(i === 1 ? "timing" : "protocol").study;
  for (const [metric, p] of Object.entries(predictions)) {
    const row = {
      id: `CONTEXT.${i + 1}`,
      q: { experiment: study, metric },
      p,
      v: summary[metric],
      c: `context_${file}_test`,
    };
    equal(
      audit.matched.filter((r) => r.id === row.id && r.q.metric === metric),
      [row]
    );
    if (p !== row.v) {
      mismatches.push(row);
    }
  }
}
equal(audit.matched.length, 25);
equal(
  mismatches.map((m) => [m.q.metric, m.p, m.v]),
  [["twoEditPairs", 40, 36]]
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
const example = evalLionSync(json("example"));
equal(example, {
  before: true,
  preview: { grant: false, tautology: true, literal: true, question: false },
  after: true,
});
console.log({ example, result, mismatches });

for (const { file, digest } of logs) {
  const raw = run("bun", [`${dir}/${file}.mjs`]);
  equal(hash(raw), digest, file);
  console.log(raw.split("\n")[0]);
}
