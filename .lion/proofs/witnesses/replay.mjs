// Run at the repository root. Re-execute each experiment and the Lean
// development before comparing the dated Lion proof and project records.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const dir = ".lion/proofs/witnesses";
const read = (p) => readFileSync(p, "utf8");
const json = (name) => JSON.parse(read(`${dir}/${name}.json`));
const hash = (s) => createHash("sha256").update(s).digest("hex");
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { env, encoding: "utf8" });
const path = `${dir}/transcript.jsonl`,
  transcript = read(path);
const [pin, ...logs] = transcript.trim().split("\n").map(JSON.parse);
equal(pin.revision, json("protocol").revision);
for (const ref of [pin.revision, "HEAD"]) {
  equal(run("git", "rev-parse", `${ref}:packages/core/src`).trim(), pin.tree);
}
equal(
  run(
    "git",
    "status",
    "--porcelain",
    "--",
    "packages/core/src",
    "bun.lock",
    "packages/examples/engineering-dev-graph.json"
  ),
  ""
);
for (const [name, digest] of Object.entries(pin.hashes)) {
  equal(hash(read(name)), digest, name);
}
equal(
  logs.map((x) => x.file),
  ["native", "key", "duplicate", "bound", "graph", "law"]
);
equal(pin.lean, "4.21.0");
ok(run("lean", "--version").includes(`version ${pin.lean},`));
const facts = [["keep_revision", pin.revision, path, hash(transcript)]],
  expected = [];
for (const [i, log] of logs.entries()) {
  const { file, digest } = log,
    law = file === "law";
  const cmd = law ? "lean" : "bun",
    arg = law ? `${dir}/Retraction.lean` : `${dir}/${file}.mjs`;
  equal(log.command, `${cmd} ${arg}`);
  equal(log.path, `${dir}/${file}.${law ? "txt" : "jsonl"}`);
  equal(log.exit, 0);
  equal(hash(read(log.path)), digest);
  const actual = run(cmd, arg);
  equal(hash(actual), digest, file);
  console.log(file, "matched");
  if (law) {
    ok(!actual.includes("sorryAx"));
    equal(actual.trim().split("\n").length, 12);
    continue;
  }
  const measured = JSON.parse(actual.split("\n")[0]);
  const plan = json(file === "native" ? "protocol" : file);
  equal(Object.keys(plan.predictions).sort(), Object.keys(measured).sort());
  for (const [metric, v] of Object.entries(measured)) {
    facts.push(["keep_measure", file, metric, v]);
    expected.push({
      id: `KEEP.${i + 1}`,
      q: { experiment: plan.study, metric },
      p: plan.predictions[metric],
      v,
      c: `keep_${file}_test`,
    });
  }
}
const lean = read(`${dir}/Retraction.lean`);
for (const [before, after] of [
  ["∃ u, sub u w ∧ o u ≠ o (drop u f)", "∃ u, u = w ∧ o u ≠ o (drop u f)"],
  ["core o w i ∨ core p w i", "core o w i ∧ core p w i"],
  ["xs.length ≤ 2*d", "xs.length ≤ d"],
]) {
  const mutant = lean.replace(before, after);
  ok(mutant !== lean);
  const r = spawnSync("lean", ["--stdin"], {
    input: mutant,
    env,
    encoding: "utf8",
  });
  equal(r.status, 1);
  ok(r.stdout.includes("error:"));
}
const receipt = JSON.parse(read(`${dir}.lion.json`));
equal(
  receipt.find((f) => f[0] === "fact"),
  ["fact", ...facts]
);
equal(
  receipt.find((f) => f[0] === "rule"),
  ["rule", ["checked_removals", "2026-12-15"], ...facts]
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
equal(example.beforeOpen.access, false);
equal(example.beforeOpen.oldProofValid, false);
equal(example.withoutBadge, [{ x: "u", y: "a" }]);
equal(example.withBadge.matches, example.withoutBadge);
equal(example.withBadge.oldProofValid, false);
equal(example.afterRemoval, true);

const database = await openProjectDatabase("factory/project.json");
const audit = await evalLion(
  {
    missing: ["query", ["project_undefined", "?id"]],
    forecast: [
      "query",
      [
        "and",
        ["predicts", "?id", "?q", "?p"],
        ["string/startsWith", "?id", "KEEP."],
      ],
    ],
    answer: [
      "query",
      [
        "and",
        ["answer", "?q", "?v", "?c"],
        ["string/startsWith", "?c", "keep_"],
      ],
    ],
    link: [
      "query",
      [
        "project_link",
        ["quote", "research"],
        "KEEP.result",
        ["quote", "research"],
        "?target",
      ],
    ],
    claims: ["query", ["claim", "?c", "keep_argument", "?quote", "?values"]],
  },
  { database }
);
equal(audit.missing, []);
equal(expected.length, 62);
equal(audit.forecast.length, 62);
equal(audit.answer.length, 62);
equal(audit.claims.length, 5);
for (const t of [
  "INPUT.result",
  "TRACE.result",
  "FOLD.reuse",
  "MATH.result",
  "KEEP.least",
  "keep_laws",
  "keep_receipt",
]) {
  ok(audit.link.some((l) => l.target === t));
}
const report = read(".lion/research/behaviour/witnesses.md");
for (const { id, q, p, v, c } of expected) {
  equal(
    audit.forecast.filter((r) => r.id === id && r.q.metric === q.metric),
    [{ id, q, p }]
  );
  equal(
    audit.answer.filter((r) => r.c === c && r.q.metric === q.metric),
    [{ q, v, c }]
  );
  const claim = audit.claims.find((r) => r.c === c);
  equal(claim.values[q.metric], v);
  ok(report.includes(claim.quote), claim.quote);
  ok(audit.link.some((l) => l.target === c));
}
const misses = expected
  .filter((r) => r.p !== r.v)
  .map((r) => [r.q.metric, r.p, r.v]);
equal(misses, [["duplicateAffectsAbsence", true, false]]);
console.log({ result, comparisons: expected.length, misses });
