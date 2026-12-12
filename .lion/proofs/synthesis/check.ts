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
const program = JSON.parse(read("../synthesis.lion.json"));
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
    "boundary",
    "cli",
    "oracle-planning",
    "examples",
    "approval",
  ]
);
ensure.equal(new Set(rows.map((r) => r.name)).size, rows.length);
ensure.deepEqual(named("subject"), [
  ["subject", rows[0].commit, ".lion/proofs/synthesis/transcript.jsonl"],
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
  const log =
    process.argv[2] ??
    ([
      "finalprobes.log",
      "mutate2.log",
      "extra.log",
      "examples.log",
      "approval.log",
    ].includes(row.file)
      ? import.meta.dirname
      : null);
  if (log) {
    const raw = readFileSync(join(log, row.file));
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
console.log(
  JSON.stringify({
    subject: rows[0].commit,
    observations: rows.length,
    ...result,
  })
);
