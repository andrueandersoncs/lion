// From the root, run bun .lion/proofs/sufficiency/replay.mjs
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { evalLion, evalLionSync } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { path as graph } from "./dependencies.mjs";
import { path as permission } from "./logic.mjs";
import { path as shipments } from "./shipments.mjs";
import { path as wal } from "./wal.mjs";

const folder = ".lion/proofs/sufficiency";
const read = (p) => readFileSync(p, "utf8");
const sha = (x) => createHash("sha256").update(x).digest("hex");
const protocols = ["protocol", "transfer"].map((name) =>
  JSON.parse(read(`${folder}/${name}.json`))
);
const inputs = [
  graph,
  shipments,
  wal,
  permission,
  ...[
    "protocol.json",
    "transfer.json",
    "check.mjs",
    "logic.mjs",
    "universe.mjs",
    "shipments.mjs",
    "wal.mjs",
    "dependencies.mjs",
    "determines.lion.json",
    "minimal.lion.json",
  ].map((f) => `${folder}/${f}`),
];
const programHash = sha(
  JSON.stringify(inputs.map((path) => [path, sha(read(path))]))
);
const log = `${folder}/transcript.jsonl`;
const rerun = (file) => execFileSync("bun", [file], { encoding: "utf8" });
rerun(".lion/proofs/permission/replay.mjs");
strictEqual(sha(rerun(`${folder}/check.mjs`)), sha(read(log)));
const [trial, extension, ...reports] = read(log)
  .trim()
  .split("\n")
  .map(JSON.parse);
const database = await openProjectDatabase("factory/project.json");
const { scores, links, claims, missing } = await evalLion(
  {
    scores: [
      "query",
      [
        "and",
        ["predicts", "?id", "?q", "?expected"],
        ["string/startsWith", "?id", "KEY."],
        ["answer", "?q", "?found", "?source"],
      ],
    ],
    links: [
      "query",
      [
        "project_link",
        ["quote", "research"],
        "PERM.next",
        ["quote", "research"],
        "KEY.results",
      ],
    ],
    claims: ["query", ["claim", "?id", "key_results", "?text", "?_"]],
    missing: ["query", ["project_undefined", "?any"]],
  },
  { database }
);
deepStrictEqual(missing, []);
strictEqual(links.length, 1);
strictEqual(scores.length, 21);
for (const [i, p] of protocols.entries()) {
  const outcome = [trial, extension][i];
  const source = `key_run_${i + 1}`;
  ok(claims.some((c) => c.id === source && c.text === outcome.statement));
  for (const [metric, expected] of Object.entries(p.predictions)) {
    const q = { experiment: p.study, metric };
    deepStrictEqual(
      scores.filter((r) => r.q.metric === metric),
      [{ id: `KEY.${i + 1}`, q, expected, found: outcome[metric], source }]
    );
  }
}
// One witness from every workload, plus the three original graph keys and
// the cross-database control. Check that each prior pair was actually minimal.
const choose = (name, target, fields) =>
  reports
    .find((r) => r.name === name && r.target === target)
    .witnesses.find((w) => JSON.stringify(w.fields) === JSON.stringify(fields));
const old = reports.find(
  (r) => r.name === "dependencies" && r.target === "direct"
);
const selected = [
  choose("permissions", "reusePlan", ["start", "end", "sameRows", "sameEdits"]),
  choose("grants", "cost", ["reason"]),
  choose("holes", "certain", ["base", "namedProof"]),
  choose("dependencies", "direct", ["downstream"]),
  choose("shipments", "selectedLines", [
    "region",
    "supplierUnits",
    "shipmentCount",
  ]),
  choose("wal", "allStepsLegal", ["fault", "pairs"]),
  ...old.minima.map((k) => choose("expanded", "direct", k)),
  extension.plan,
];
strictEqual(selected.length, 10);
const basis = [
  "recorded",
  protocols[0].revision,
  log,
  sha(read(log)),
  programHash,
];
const rows = selected.flatMap((w, i) =>
  [w.left, w.right].map((id, k) => [
    "reading",
    i,
    ["quote", id],
    ["quote", w.key],
    ["quote", w.answers[k]],
  ])
);
const facts = ["fact", basis, ...rows];
const proof = JSON.parse(read(`${folder}.lion.json`));
deepStrictEqual(
  proof.find((x) => x[0] === "fact"),
  facts
);
const result = evalLionSync(proof);
deepStrictEqual(result, {
  proved: true,
  valid: true,
  vacuous: false,
  missing: false,
  substitution: false,
  stale: false,
});
console.log({ trial, extension, assessed: scores.length, receipt: result });
