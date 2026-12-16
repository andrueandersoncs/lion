// Run from the root. --write updates the deterministic receipt after all checks pass.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { evalLion, evalLionSync } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { costs } from "./cost.mjs";
import { compare } from "./metrics.mjs";

const dir = ".lion/research/greenfield";
const proofDir = ".lion/proofs/finite";
const revision = "377bac0c42ec2cbccbf5e6eecebe6adaeceb6390";
const read = (p) => readFileSync(p, "utf8");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const exec = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8" }).trim();
const logs = [];
function check(path) {
  const out = exec("bun", path);
  const results = out.split("\n").map((s) => JSON.parse(s));
  logs.push({ command: `bun ${path}`, exit: 0, results });
  return results;
}
for (const path of [
  "bun.lock",
  "packages/core/src",
  "packages/examples",
  ".lion/observations",
  ".lion/proofs/unified",
]) {
  invariant.equal(exec("git", "diff", "--name-only", revision, "--", path), "");
}
const frozen = new Set();
for (const row of read(`${dir}/freeze.sha256`).trim().split("\n")) {
  const [hash, path] = row.split("  ");
  invariant.equal(sha(read(path)), hash, path);
  frozen.add(path);
}
invariant.equal(frozen.size, 7);
const snapshot = "counterexamples/evaluator-at-freeze.txt";
for (const path of [snapshot, "library.json"]) {
  invariant(frozen.has(`${dir}/${path}`));
}
// Format an in-memory copy. The original trial and the reviewed edits remain reproducible.
const input = read(`${dir}/${snapshot}`)
  .replace("Symbol()", 'Symbol("Work allowance exhausted")')
  .replace("=> local.set(k,values[i])", "=> { local.set(k,values[i]); }");
const formatted = execFileSync(
  "bun",
  [
    "x",
    "biome",
    "check",
    "--write",
    "--unsafe",
    `--stdin-file-path=${dir}/language.mjs`,
  ],
  { input, encoding: "utf8" }
);
invariant.equal(formatted, read(`${dir}/language.mjs`));
const [{ lean, mutants }] = check(`${proofDir}/replay.mjs`);
const [base] = check(`${dir}/metrics.mjs`);
const [grants] = check(`${dir}/grant.mjs`);
const [laws] = check(`${dir}/laws.mjs`);
const [port] = check(`${dir}/ports.mjs`);
const [win, coverage] = check(`${dir}/coverage.mjs`);
const [museum] = check(`${dir}/museum.mjs`);
const [cut] = check(`${dir}/cut.mjs`);
const [fault] = check(`${dir}/faults.mjs`);
const [tables] = check(`${dir}/public.mjs`);
const [viewer] = check(`${dir}/explorer.mjs`);
invariant.deepEqual([viewer.tasks, viewer.views], [6, 18]);
invariant.deepEqual(
  [laws.correction.agreementErrors, laws.correction.correctedErrors],
  [9, 0]
);
const saved = JSON.parse(read(`${dir}/cost.json`));
const actual = await costs();
const original = JSON.parse(read(`${dir}/baseline.json`));
const four = await compare(Object.keys(original.obligations));
const firstFive = await compare([
  ...Object.keys(original.obligations),
  "grant",
]);
for (const key of ["sizes", "consensus", "trust"]) {
  invariant.deepEqual(actual[key], saved[key]);
}
for (const [task, row] of Object.entries(actual.rows)) {
  invariant.equal(row.work, saved.rows[task].work);
  for (const lang of ["lion", "observation", "candidate"]) {
    const { median, microseconds } = saved.rows[task][lang];
    invariant.equal(microseconds.length, 5);
    invariant.equal(median, microseconds.toSorted((a, b) => a - b)[2]);
  }
}

const db = await openProjectDatabase("factory/project.json");
const links = await evalLion(
  JSON.parse(read(".lion/proofs/greenfield/links.lion.json")),
  { database: db }
);
invariant.deepEqual(
  links,
  JSON.parse(read(".lion/proofs/greenfield/evidence.log"))
);
const report = read(`${dir}/report.md`);
const protocol = read(`${dir}/protocol.md`);
const take = (r, ...keys) => Object.fromEntries(keys.map((k) => [k, r[k]]));
const studies = {
  BASE: {
    result: {
      oldTasks: Object.keys(original.obligations).length,
      prototypeCertificate: original.observation.rows.consensus.certificate,
    },
  },
  RUN: {
    lean: { lean, mutants },
    result: take(
      grants,
      "signature",
      "binaryPolicies",
      "mayErrors",
      "mustErrors",
      "staleAccepted",
      "emptyGuaranteed"
    ),
  },
  PORT: {
    result: {
      ...port,
      fewerRules: four.total.candidate.rules < base.observation.rules,
      largerTree: four.total.withLibrary.nodes > base.observation.nodes,
    },
  },
  COVER: { result: take(coverage, "identities", "parity") },
  WIN: { result: take(win, "graphs", "undecided", "mismatches") },
  LABEL: {
    result: {
      ...take(museum, "subsets", "fixtures", "mismatches", "crossing"),
      newPrimitives:
        actual.sizes.total.candidate.rules - firstFive.total.candidate.rules,
    },
  },
  CUT: {
    result: take(
      cut,
      "expanded",
      "binaryShortcutFails",
      "relationalGraph",
      "unaryBounds"
    ),
  },
  REPAIR: { result: fault },
  PUBLIC: {
    result: take(tables, "signature", "missingRejected", "compositions"),
  },
};
const query = (...goal) => evalLion(["query", goal], { database: db });
invariant.deepEqual(await query("project_undefined", "?id"), []);
let predictions = 0;
for (const [name, claims] of Object.entries(studies)) {
  const study = `GF.${name}`;
  const agenda = await query(
    "research_agenda",
    study,
    "?id",
    "?_",
    "?selected",
    "?_",
    "?worst"
  );
  invariant.equal(agenda.length, 2);
  invariant(agenda.some((q) => q.id === q.selected && q.worst === 1));
  const expected = [];
  for (const [suffix, facts] of Object.entries(claims)) {
    const id = `gf_${name.toLowerCase()}_${suffix}`;
    const rows = await query("claim", id, "gf_protocol", "?quote", "?facts");
    invariant.equal(rows.length, 1);
    invariant(protocol.includes(rows[0].quote), id);
    invariant.deepEqual(rows[0].facts, facts, id);
    const answers = Object.entries(facts).map(([metric, v]) => ({
      q: { experiment: study, metric },
      v,
    }));
    invariant.deepEqual(
      new Set(await query("answer", "?q", "?v", id)),
      new Set(answers)
    );
    expected.push(...answers);
    invariant.equal(
      (await query("research_review", study, id, "?learned", "?next")).length,
      1
    );
    invariant.equal(
      (await query("register_link", "S31", "traces_to", `research:${id}`))
        .length,
      1
    );
  }
  const forecasts = await query("predicts", study, "?q", "?v");
  invariant.deepEqual(new Set(forecasts), new Set(expected));
  predictions += expected.length;
}
const [decision] = await query(
  "claim",
  "gf_choice",
  "gf_report",
  "?quote",
  "?choice"
);
invariant(report.includes(decision.quote));
const selected = decision.choice.options.find(
  (x) => x.id === decision.choice.chosen_option
);
invariant.deepEqual(
  selected.tradeoffs,
  decision.choice.mitigations.map((m) => m.tradeoff)
);
const metrics = {
  ...port,
  policies: grants.binaryPolicies,
  guarantees: grants.guarantees,
  families: grants.families,
  subsets: museum.subsets,
  inventory: coverage.identities,
  tested: coverage.implemented,
  controls: coverage.controls,
  lean,
  mutants,
  predictions,
  malformedAccepted: fault.malformedAccepted,
  rules: actual.sizes.total.candidate.rules,
  program: actual.sizes.total.candidate.nodes,
  combined: actual.sizes.total.withLibrary.nodes,
};
logs.push({
  command: "Live project queries and deterministic measurement checks",
  exit: 0,
  metrics,
});
const files = [
  ...readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((x) => x.isFile())
    .map((x) => `${x.parentPath}/${x.name}`),
  "factory/project.json",
  "bun.lock",
  `${proofDir}/Fold.lean`,
  `${proofDir}/replay.mjs`,
  ".lion/proofs/greenfield/links.lion.json",
  ".lion/proofs/greenfield/evidence.log",
].sort();
const log = `${proofDir}/evidence.log`,
  transcript = `${proofDir}/transcript.jsonl`;
const output = `${logs.map((x) => JSON.stringify(x)).join("\n")}\n`;
const record = `${JSON.stringify({
  revision,
  bun: Bun.version,
  inputs: Object.fromEntries(files.map((f) => [f, sha(read(f))])),
  command: `bun ${dir}/verify.mjs`,
  log,
  sha256: sha(output),
  metrics,
})}\n`;
const basis = ["basis", revision, transcript, sha(record), log, sha(output)];
const facts = Object.entries(metrics).map(([k, v]) => [
  "result",
  ["quote", k],
  v,
]);
const target = ["supported", "GREENFIELD.1"];
const remove = ["retract", ["result", "mismatches", 0]];
const wrong = ["fact", ["result", "mismatches", 1]];
const proof = [
  "begin",
  ["relation", "basis", ["revision", "transcript", "digest", "log", "hash"]],
  ["relation", "result", ["name", "value"]],
  ["relation", "conflict", ["name"]],
  ["relation", "supported", ["goal"]],
  ["fact", basis, ...facts],
  [
    "rule",
    ["conflict", "?k"],
    ["result", "?k", "?x"],
    ["result", "?k", "?y"],
    ["!=", "?x", "?y"],
  ],
  ["rule", target, basis, ...facts, ["not", ["conflict", "?_"]]],
  ["define", "cert", ["proof/prove", target]],
  {
    valid: ["proof/valid?", "cert", ["quote", target]],
    proved: ["object/get", "cert", "proved"],
    vacuous: ["object/get", "cert", "vacuous", false],
    wrong: ["proof/valid?", "cert", ["quote", ["supported", "UNIFY.1"]]],
    omission: ["assuming", remove, target],
    substitution: ["assuming", remove, wrong, target],
    contradiction: ["assuming", wrong, target],
    stale: [
      "assuming",
      ["retract", basis],
      ["fact", basis.with(1, "old")],
      target,
    ],
  },
];
const result = evalLionSync(proof);
invariant.deepEqual(result, {
  valid: true,
  proved: true,
  vacuous: false,
  wrong: false,
  omission: false,
  substitution: false,
  contradiction: false,
  stale: false,
});
for (const [p, s] of [
  [log, output],
  [transcript, record],
  [
    `${proofDir}/evidence.lion.json`,
    `[\n${proof.map((x) => JSON.stringify(x)).join(",\n")}\n]\n`,
  ],
]) {
  if (process.argv.includes("--write")) {
    writeFileSync(p, s);
  }
  invariant.equal(sha(read(p)), sha(s), p);
}
console.log(JSON.stringify({ metrics, result }));
