/** Authenticate the receipt against the local capture directory, then try every omission. */
import { strict as ensure } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./account.ts";
import { evalLion } from "@lionlang/core";
import { LOCAL_GATES } from "../../../packages/metrics/src/local-gates.ts";

const digest = (s: string | Buffer) =>
  createHash("sha256").update(s).digest("hex");
const logs = process.argv[2];

const proof = JSON.parse(
  readFileSync(join(import.meta.dirname, "../lion-trust.lion.json"), "utf8")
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
ensure(rows.every((r) => r.commit === rows[0].commit));
ensure.deepEqual(
  facts.filter((f: unknown[]) => f[0] === "required"),
  rows.map((r) => ["required", r.name, 0])
);
const controls = JSON.parse(
  readFileSync(join(import.meta.dirname, "controls.json"), "utf8")
);
ensure.equal(controls.revision, controls.observer.sample.sha);
ensure.equal(
  controls.revision,
  rows.find((r) => r.name === "scripted-controls")?.controlRevision
);
ensure.equal(controls.calibration.green, 6);
ensure.equal(controls.calibration.public.length, 2);
ensure.equal(controls.calibration.privateFailedAssertions.length, 4);
ensure(
  controls.calibration.public.every(
    (t) => t.sha === controls.revision && t.failedAssertions > 0
  )
);
ensure(
  controls.calibration.privateFailedAssertions.every(
    (n) => Number.isSafeInteger(n) && n > 0
  )
);
ensure.equal(controls.observer.sample.sample.total, 65);
ensure.equal(controls.observer.sample.sample.passed, 65);
ensure.equal(controls.observer.report.enqueuedTaskIds.length, 0);
const samples = JSON.parse(
  readFileSync(join(import.meta.dirname, "scripted.json"), "utf8")
);
ensure.equal(samples.revision, rows[0].commit);
ensure.equal(samples.rawSha256, controls.privateRollouts.rawSha256);
ensure.equal(samples.results.length, 24);
for (let i = 0; i < samples.results.length; i++) {
  const r = samples.results[i];
  ensure.equal(r.rolloutIndex, i % 3);
  ensure.equal(r.passed, i % 3 === 2);
  ensure.equal(r.verified, i % 3 === 2);
  ensure.equal(r.tokens, null);
}
const faults = JSON.parse(
  readFileSync(join(import.meta.dirname, "diff-original.json"), "utf8")
);
const outcomesOf = (name: string) =>
  readFileSync(join(import.meta.dirname, name), "utf8")
    .split("\n")
    .filter((line) => /^(CAUGHT|MISSED) /.test(line));
ensure.equal(faults.length, 20);
for (const [log, misses] of [
  ["diff1.log", 8],
  ["diff2.log", 0],
] as const) {
  const cases = outcomesOf(log);
  ensure.equal(cases.filter((c) => c.startsWith("MISSED")).length, misses);
  ensure.deepEqual(
    cases.map((c) => c.replace(/^\S+\s+/, "")).sort(),
    faults.map((f) => f.name).sort()
  );
}

ensure.equal(controls.observer.report.healthy, true);
const artifacts = JSON.parse(
  readFileSync(join(import.meta.dirname, "artifacts.json"), "utf8")
);
for (const [file, hash] of Object.entries(artifacts)) {
  ensure.equal(
    digest(readFileSync(join(import.meta.dirname, file))),
    hash,
    file
  );
}
ensure.equal(facts[0][1], rows[0].commit);
if (logs) {
  const verified = readFileSync(join(logs, "verify.log"), "utf8");
  ensure(verified.includes(`${LOCAL_GATES.length} local checks passed`));
  ensure.deepEqual(
    verified
      .split("\n")
      .filter((l) => l.startsWith("==> "))
      .map((l) => l.slice(4)),
    commands
  );
}
for (const row of rows) {
  if (!logs && row.file !== "artifacts.json") {
    continue;
  }
  ensure.equal(
    digest(
      readFileSync(
        join(
          row.file === "artifacts.json" ? import.meta.dirname : logs,
          row.file
        )
      )
    ),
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
    logsChecked: logs ? new Set(rows.map((r) => r.file)).size - 1 : 0,
    artifactsChecked: Object.keys(artifacts).length,
  })
);
