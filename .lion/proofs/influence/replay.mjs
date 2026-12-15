// Run at the repository root. Re-execute each experiment and the Lean
// development before comparing the dated Lion proof and project records.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const dir = ".lion/proofs/influence";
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
equal(pin.revision, json("mixed").revision);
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
  [
    "mixed",
    "compile",
    "scale",
    "leaves",
    "order",
    "local",
    "shared",
    "never",
    "law",
  ]
);
equal(pin.lean, "4.21.0");
ok(run("lean", "--version").includes(`version ${pin.lean},`));
const temp = mkdtempSync(join(tmpdir(), "lion-influence-"));
const facts = [["move_revision", pin.revision, path, hash(transcript)]],
  expected = [];
try {
  const dep = run(
    "lean",
    "-o",
    join(temp, "Retraction.olean"),
    ".lion/proofs/witnesses/Retraction.lean"
  );
  ok(!dep.includes("sorryAx"));
  env.LEAN_PATH = temp;
  for (const [i, log] of logs.entries()) {
    const { file, digest } = log,
      law = file === "law";
    const cmd = law ? "lean" : "bun",
      arg = law ? `${dir}/Influence.lean` : `${dir}/${file}.mjs`;
    equal(log.command, `${cmd} ${arg}`);
    equal(log.path, `${dir}/${file}.${law ? "txt" : "jsonl"}`);
    equal(log.exit, 0);
    equal(hash(read(log.path)), digest);
    const actual = run(cmd, arg);
    equal(hash(actual), digest, file);
    console.log(file, "matched");
    if (law) {
      ok(!actual.includes("sorryAx"));
      equal(actual.trim().split("\n").length, 18);
      continue;
    }
    const measured = JSON.parse(actual.split("\n")[0]);
    const plan = json(file);
    equal(Object.keys(plan.predictions).sort(), Object.keys(measured).sort());
    for (const [metric, v] of Object.entries(measured)) {
      facts.push(["move_measure", file, metric, v]);
      expected.push({
        id: `MOVE.${i + 1}`,
        q: { experiment: plan.study, metric },
        p: plan.predictions[metric],
        v,
        c: `move_${file}_test`,
      });
    }
  }
  const lean = read(`${dir}/Influence.lean`);
  for (const [before, after] of [
    ["w i ∨ (r i ∧ a i)", "w i"],
    ["right.foldl stepM (store v)", "left.foldl stepM (store w)"],
    ["keep w (core o (enlarge w r))", "core o (enlarge w r)"],
    ["o w ≠ o (drop w f) ↔ cite (o w) f", "o w = o (drop w f) ↔ cite (o w) f"],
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
} finally {
  rmSync(temp, { recursive: true, force: true });
}
const receipt = JSON.parse(read(`${dir}.lion.json`));
equal(
  receipt.find((f) => f[0] === "fact"),
  ["fact", ...facts]
);
equal(
  receipt.find((f) => f[0] === "rule"),
  ["rule", ["checked_influence", "2026-12-15"], ...facts]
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
equal(example.absent, ["access", "u"]);
equal(example.because.map((item) => item.because[0].fact[2]).sort(), [
  "a",
  "b",
]);
const database = await openProjectDatabase("factory/project.json");
const audit = await evalLion(
  {
    missing: ["query", ["project_undefined", "?id"]],
    forecast: [
      "query",
      [
        "and",
        ["predicts", "?id", "?q", "?p"],
        ["string/startsWith", "?id", "MOVE."],
      ],
    ],
    answer: [
      "query",
      [
        "and",
        ["answer", "?q", "?v", "?c"],
        ["string/startsWith", "?c", "move_"],
      ],
    ],
    link: [
      "query",
      [
        "project_link",
        ["quote", "research"],
        "MOVE.result",
        ["quote", "research"],
        "?target",
      ],
    ],
    claims: ["query", ["claim", "?c", "move_argument", "?quote", "?values"]],
  },
  { database }
);
equal(audit.missing, []);
equal(expected.length, 86);
equal(audit.forecast.length, 86);
equal(audit.answer.length, 86);
equal(audit.claims.length, 8);
for (const t of [
  "INPUT.result",
  "TRACE.result",
  "FOLD.reuse",
  "MATH.result",
  "KEEP.least",
  "KEEP.next",
  "MOVE.mixed",
  "MOVE.order",
  "MOVE.next",
  "move_laws",
  "move_receipt",
]) {
  ok(audit.link.some((l) => l.target === t));
}
const report = read(".lion/research/behaviour/influence.md");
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
equal(misses, [
  ["intervalErrors", 0, 4],
  ["rebuildErrors", 0, 4],
  ["classErrors", 0, 4],
  ["coreErrors", 0, 10],
  ["controlReconstructionFails", true, false],
]);
console.log({ result, comparisons: expected.length, misses });
