/** Reconcile every receipt row with the implementation's local gate list. An optional
 * capture directory allows re-hashing the uncommitted suite and targeted test logs. */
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
const program = JSON.parse(read("../realize.lion.json"));
const lines = read("transcript.jsonl").trim().split("\n");
const rows = lines.map((line) => JSON.parse(line));
const facts = program.find((r: unknown[]) => r[0] === "fact").slice(1);
const named = (relation: string) =>
  facts.filter((r: unknown[]) => r[0] === relation);
const expected = LOCAL_GATES.map((gate) => ["bun", ...gate].join(" "));
ensure.deepEqual(
  rows.filter((r) => r.file === rows[0].file).map((r) => r.command),
  expected
);
const extras = [
  "mutation",
  "properties",
  "studio",
  "core",
  "docs",
  "growth",
  "baseline",
  "scale",
  "repeat",
  "replay",
  "refactor",
  "prior-art",
  "erasure",
  "arithmetic",
  "factory",
];
ensure.deepEqual(
  rows.slice(expected.length).map((r) => r.name),
  extras
);
ensure.equal(new Set(rows.map((r) => r.name)).size, rows.length);
ensure.deepEqual(named("subject"), [
  ["subject", rows[0].commit, ".lion/proofs/realize/transcript.jsonl"],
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
  if (rawLog || ![rows[0].file, "targeted"].includes(row.file)) {
    const raw = rawLog
      ? readFileSync(join(rawLog, row.file))
      : readFileSync(join(import.meta.dirname, `${row.file}.log`));
    ensure.equal(hash(raw), row.sha256);
    ensure(raw.toString().includes(row.observation));
  }
}
if (process.argv[2]) {
  const suite = readFileSync(join(process.argv[2], rows[0].file), "utf8");
  ensure.deepEqual(
    Array.from(suite.matchAll(/^==> (bun .*)$/gm), (m) => m[1]),
    expected
  );
  ensure(suite.trim().endsWith("18 local checks passed\n[exit status 0]"));
  const counts = Array.from(suite.matchAll(/Tests +(\d+) passed/g), (m) =>
    Number(m[1])
  );
  ensure.equal(
    counts.reduce((a, b) => a + b, 0),
    1724
  );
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

const after = observations("bench3.log");
ensure.deepEqual(after, observations("bench4.log"));
const before = observations("baseline.log");
ensure.equal(after.filter((e) => e.subsets).length, 21);
const semantic = (data: typeof before) =>
  data.map(({ wireBytes, ...row }) =>
    row.name === "Factory" ? row : { ...row, wireBytes }
  );
ensure.deepEqual(semantic(after), semantic(before));
const proof = read("arch2.log").trim().split("\n");
const graph = JSON.parse(proof[0]);
const actual = JSON.parse(proof[1]);
const edits = JSON.parse(read("extractions.json")).flatMap(
  (p: { roots: unknown[] }) => p.roots
);
ensure.equal(graph.examined, 2 ** edits.length);
ensure.deepEqual(graph.acyclic, [
  { mask: 61, cost: 5 },
  { mask: 63, cost: 6 },
]);
ensure.equal(
  actual.expected,
  Math.min(...graph.acyclic.map((x: { cost: number }) => x.cost))
);
ensure.equal(actual.actions.length, actual.expected);
ensure.equal(actual.graph.before.length, 11);
ensure.deepEqual(actual.graph.remaining, []);
ensure.equal(actual.typescript.sameExports, true);
ensure.equal(actual.typescript.publicNames, 119);
ensure.equal(actual.files, 15);
ensure.equal(actual.rejected, 16);
ensure.equal(actual.typescript.typeInclusiveBefore, 283);
ensure.equal(actual.typescript.typeInclusiveAfter, 276);
ensure.equal(actual.typescript.preserved, 423);
ensure.deepEqual(actual.typescript.diagnostics, []);
ensure.equal(actual.injectedTypeError, 2322);
ensure.deepEqual(actual.typescript.addedCycles, []);
const arithmetic = JSON.parse(read("balance.log").split("\n")[0]);
ensure.equal(arithmetic.provedOn, 2_000_001);
ensure.deepEqual(arithmetic.proof, {
  proved: true,
  valid: true,
  vacuous: false,
  counterexample: null,
});
ensure(
  arithmetic.ranges.length > 0 &&
    arithmetic.ranges.every((r: { valid: boolean }) => r.valid)
);
ensure.equal(arithmetic.control.proved, false);
ensure(arithmetic.control.counterexample);
const repaired = read("factory.log").trim().split("\n");
ensure.equal(repaired.pop(), "[exit status 0]");
ensure.equal(repaired.length, 2);
for (const [index, line] of repaired.entries()) {
  const entry = JSON.parse(line);
  ensure.equal(entry.tie, index === 0);
  ensure.equal(entry.cost, index === 0 ? 2 : 4);
  ensure.equal(entry.cause.verdict, "fail");
  ensure.equal(entry.cause.reads.length, 1);
  ensure.equal(entry.cause.evidence.cause.code, "foreman-in-nested-scope");
  ensure.equal(entry.verified, 8);
  ensure.equal(entry.unchanged, true);
}
const model = JSON.parse(read("../../research/scale/model.json"));
const probe = JSON.parse(read("../../research/scale/probes/realize.json"));
const factsOf = (name: string) =>
  model.flatMap((r: unknown[]) =>
    r[0] === "fact" ? r.slice(1).filter((t: string[]) => t[0] === name) : []
  );
const topics = [
  "counterexample-guided synthesis",
  "abstraction refinement",
  "incremental constraint solving",
  "program synthesis",
  "bidirectional transformations",
  "proof-producing optimization",
];
ensure.deepEqual(
  factsOf("obligation").map((t: string[]) => t[1]),
  topics
);
const research = evalLionSync([...model, ...probe.slice(1)]) as {
  complete: boolean;
  valid: boolean;
  sensitive: boolean;
  lemmaValid: boolean;
  vacuous: boolean;
  gaps: string[];
  scope: string[];
  omission: string[][];
  ambiguity: string[];
  support: { fact: string[] }[];
};
ensure(
  research.complete &&
    research.valid &&
    research.sensitive &&
    research.lemmaValid &&
    research.vacuous === false
);
ensure.deepEqual(research.gaps, []);
ensure.deepEqual(research.scope, topics.toSorted());
ensure.deepEqual(
  research.omission,
  topics.map((x) => [x])
);
ensure.deepEqual(research.ambiguity, [topics[0]]);
const papers = factsOf("claim").filter(
  ([, id]: string[]) => id?.startsWith("c-realize-") || id === "c_bounds"
);
ensure.equal(papers.length, 8);
for (const [, , paper, quote, field] of papers) {
  ensure(read(`../../research/scale/sources/${paper}.txt`).includes(quote));
  const why = research.support.find((e) => e.fact?.[2] === paper);
  ensure.deepEqual(why?.fact, ["basis_for", field[1].topic, paper]);
}
console.log(
  JSON.stringify({
    subject: rows[0].commit,
    gates: expected.length,
    observations: rows.length,
    benchmarks: after.filter((e) => e.subsets).length,
    methods: research.scope.length,
    papers: papers.length,
    ...result,
  })
);
