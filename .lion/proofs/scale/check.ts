/** Reconcile every receipt row with the implementation's local gate list. An optional
 * capture directory allows re-hashing the uncommitted execution and browser logs. */
import { strict as ensure } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLionSync } from "@lionlang/core";
import { LOCAL_GATES } from "../../../packages/metrics/src/local-gates.ts";

const hash = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
const read = (name: string) =>
  readFileSync(join(import.meta.dirname, name), "utf8");
const program = JSON.parse(read("../scale.lion.json"));
const lines = read("transcript.jsonl").trim().split("\n");
const rows = lines.map((line) => JSON.parse(line));
const facts = program.find((r: unknown[]) => r[0] === "fact").slice(1);
const named = (relation: string) =>
  facts.filter((r: unknown[]) => r[0] === relation);
const expected = LOCAL_GATES.map((gate) => ["bun", ...gate].join(" "));
ensure.deepEqual(
  rows.filter((r) => r.file === "verify2").map((r) => r.command),
  expected
);
ensure.deepEqual(
  rows.slice(expected.length).map((r) => r.name),
  [
    "mutation",
    "targeted",
    "browser",
    "core",
    "docs",
    "speed",
    "measure",
    "repeat",
    "truth",
    "cuts",
    "views",
    "formal",
    "examples",
    "research",
  ]
);
ensure.equal(new Set(rows.map((r) => r.name)).size, rows.length);
ensure.deepEqual(named("subject"), [
  ["subject", rows[0].commit, ".lion/proofs/scale/transcript.jsonl"],
]);
ensure.deepEqual(
  named("required"),
  rows.map((r) => ["required", r.name, 0])
);
ensure.deepEqual(
  named("observed"),
  rows.map((r, i) => ["observed", r.name, r.exit, hash(lines[i] as string)])
);
for (const row of rows) {
  ensure.equal(row.commit, rows[0].commit);
  ensure.equal(row.exit, 0);
  const rawLog = process.argv[2];
  if (
    rawLog ||
    !["verify2", "properties", "ui3", "research2"].includes(row.file)
  ) {
    const raw = rawLog
      ? readFileSync(join(rawLog, row.file))
      : readFileSync(join(import.meta.dirname, `${row.file}.log`));
    ensure.equal(hash(raw), row.sha256);
    ensure(raw.toString().includes(row.observation));
  }
}
const result = evalLionSync(program);
ensure.deepEqual(result, {
  proved: true,
  valid: true,
  missing: [],
  omitted: [rows[0].name],
});
const base = program.slice(0, -2);
for (const fact of named("observed")) {
  ensure.deepEqual(
    evalLionSync([
      ...base,
      ["assuming", ["retract", fact], ["find", "?id", ["gap", "?id"]]],
    ]),
    [fact[1]]
  );
}
for (const fault of [
  ["observed", "unlisted", 0, "unknown"],
  ["observed", rows[0].name, 1, "failed"],
  ["observed", rows[0].name, 0, "duplicate"],
]) {
  ensure.deepEqual(
    evalLionSync([
      ...base,
      ["assuming", ["fact", fault], ["find", "?id", ["gap", "?id"]]],
    ]),
    [fault[1]]
  );
}

// Recompute medians from the five samples, then compare every non-timing
// observation across both captures. Ordered baselines are one-shot probes.
function median(samples: number[]) {
  ensure.equal(samples.length, 5);
  ensure(samples.every((x) => Number.isFinite(x) && x > 0));
  return samples.toSorted((a, b) => a - b)[2];
}
function observations(file: string) {
  const data = read(file).trim().split("\n");
  ensure.equal(data.pop(), "[exit status 0]");
  return data.map((line) => {
    const { raw, times, endToEndMs, searchMs, verifyMs, ...values } =
      JSON.parse(line);
    if (values.subsets) {
      ensure.equal(values.subsets, (2n ** BigInt(values.n)).toString());
      ensure(
        values.wireBytes > values.coverageBytes && values.coverageBytes > 0
      );
      if (values.name === "Factory") {
        ensure.equal(median(times), endToEndMs);
        ensure(values.verified && values.obligations === 8);
      } else {
        ensure.equal(
          median(raw.map((s: { search: number }) => s.search)),
          searchMs
        );
        ensure.equal(
          median(raw.map((s: { verify: number }) => s.verify)),
          verifyMs
        );
        ensure(raw.every((s: { rss: number }) => s.rss > 0));
        ensure.equal(values.prefixes, values.edits + 1);
      }
    }
    return values;
  });
}
const measured = observations("bench2.log");
ensure.deepEqual(measured, observations("bench3.log"));
ensure.equal(measured.filter((x) => x.subsets).length, 21);
const methods = [
  "admissible heuristics",
  "constraint propagation",
  "dependency analysis",
  "formal optimization",
  "incremental evaluation",
  "partial-order reduction",
  "symmetry reduction",
];
const model = JSON.parse(read("../../../factory/project.json"));
const probe = JSON.parse(read("../../research/scale/probes/complete.json"));
const sourceFacts = model.flatMap((r: unknown[]) =>
  r[0] === "fact" ? r.slice(1) : []
);
const matches = (rel: string) =>
  sourceFacts.filter((r: string[]) => r[0] === rel);
const assessments = matches("assessment");
ensure.deepEqual(assessments.map((a: string[]) => a[1]).sort(), methods);
for (const [, , , moduleName, anchor] of assessments) {
  ensure(
    read(`../../../packages/core/src/modules/planning/${moduleName}`).includes(
      anchor
    ),
    anchor
  );
}
const scope = new Set(matches("scale_source").map(([, id]: string[]) => id));
const papers = matches("claim").filter(([, , id]: string[]) => scope.has(id));
ensure.ok(papers.length >= 17);
ensure.deepEqual(new Set(papers.map(([, , id]: string[]) => id)), scope);
for (const [, , id, quote] of papers) {
  ensure(read(`../../research/scale/sources/${id}.txt`).includes(quote));
}
const research = evalLionSync([...model, ...probe.slice(1)]) as {
  complete: boolean;
  valid: boolean;
  sensitive: boolean;
  lemmaValid: boolean;
  vacuous: boolean;
  gaps: string[];
  scope: string[];
  omission: string[][];
  papers: { topic: string; p: string }[];
  support: { fact: string[] }[];
};
ensure.deepEqual(
  [
    research.complete,
    research.valid,
    research.sensitive,
    research.lemmaValid,
    research.vacuous,
  ],
  [true, true, true, true, false]
);
ensure.deepEqual(research.gaps, []);
ensure.deepEqual(research.scope, methods);
ensure.deepEqual(
  research.omission,
  assessments.map((a: string[]) => [a[1]])
);
ensure.equal(research.papers.length, 6);
ensure.deepEqual(
  research.support.map((x) => x.fact),
  research.papers.map((x) => ["basis_for", x.topic, x.p])
);
console.log(
  JSON.stringify({
    subject: rows[0].commit,
    observations: rows.length,
    methods: research.scope.length,
    benchmarks: measured.filter((x) => x.subsets).length,
    ...result,
  })
);
