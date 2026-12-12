/** Authenticate the receipt against the local capture directory, then try every omission. */
import { strict as ensure } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLion } from "@lionlang/core";
import { LOCAL_GATES } from "../../../packages/metrics/src/local-gates.ts";

const digest = (s: string | Buffer) =>
  createHash("sha256").update(s).digest("hex");
const logs = process.argv[2];
ensure(logs, "Pass the directory of captured logs as the first argument.");
const proof = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../factory-integrity.lion.json"),
    "utf8"
  )
);
const facts = proof.find((row: unknown[]) => row[0] === "fact").slice(1);
const lines = readFileSync(
  join(import.meta.dirname, "transcript.jsonl"),
  "utf8"
)
  .trim()
  .split("\n");
const rows = lines.map((line) => JSON.parse(line));
const commands = LOCAL_GATES.map((g) => ["bun", ...g].join(" "));
ensure.deepEqual(
  rows.filter((r) => r.file === "verify.log").map((r) => r.command),
  commands
);
const outcomes = rows.map((r, i) => [
  "observed",
  r.name,
  r.exit,
  digest(lines[i] as string),
]);
ensure.deepEqual(
  facts.filter((row: unknown[]) => row[0] === "observed"),
  outcomes
);
ensure.equal(new Set(rows.map((r) => r.name)).size, rows.length);
ensure.equal(new Set(rows.map((r) => r.commit)).size, 1);
ensure.equal(facts[0][1], rows[0].commit);
for (const row of rows) {
  ensure.equal(
    digest(readFileSync(join(logs, row.file))),
    row.sha256,
    row.file
  );
}
const clean = await evalLion(proof);
ensure.deepEqual(clean, {
  proved: true,
  valid: true,
  missing: [],
  omitted: [rows[0].name],
});
for (const obs of outcomes) {
  const challenge = [
    ...proof.slice(0, -2),
    ["assuming", ["retract", obs], ["find", "?id", ["gap", "?id"]]],
  ];
  ensure.deepEqual(await evalLion(challenge), [obs[1]]);
}
console.log(
  JSON.stringify({
    clean,
    gateCount: commands.length,
    omissions: outcomes.length,
    logs: new Set(rows.map((r) => r.file)).size,
  })
);
