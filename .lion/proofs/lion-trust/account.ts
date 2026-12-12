/** Validate paired test evidence against the actual catalog and sources. No model or network access. */
import { strict as ensure } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLion } from "@lionlang/core";
import { verifyPartition } from "../../../packages/metrics/integrity.ts";
import { MUTATIONS } from "../../../packages/metrics/src/mutations.ts";

const digest = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
const read = (file: string) =>
  readFileSync(join(import.meta.dirname, file), "utf8");
const capture = (file: string) => {
  const rows = read(file)
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  ensure.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  ensure.equal(new Set(rows.map((r) => r.rev)).size, 1);
  for (const row of rows) {
    const expected = MUTATIONS[row.id];
    ensure(
      expected && row.name === expected.name && row.file === expected.file,
      `Catalog drift at ${row.id}`
    );
  }
  return rows;
};
const original = capture("campaign.jsonl");
const disputes = capture("reruns.jsonl");
const refresh = [
  ...capture("final-targets.jsonl"),
  ...capture("recursive.jsonl"),
];
ensure.equal(new Set(refresh.map((r) => r.id)).size, refresh.length);
const ids = MUTATIONS.map((_, i) => i);
ensure.equal(original.length, ids.length);
const uncredited = original.filter(
  (r) => r.verdict !== "caught" || r.id === 535 || r.id === 536
);
ensure.deepEqual(
  new Set(disputes.map((r) => r.id)),
  new Set(uncredited.map((r) => r.id))
);
const chosen = new Map([...original, ...disputes].map((r) => [r.id, r]));
const current = (i: number) => {
  const m = MUTATIONS[i];
  ensure(m);
  const row = chosen.get(i);
  return (
    row.key === digest(JSON.stringify(m)) &&
    row.source ===
      digest(readFileSync(join(import.meta.dirname, "../../..", m.file)))
  );
};
ensure.deepEqual(
  new Set(ids.filter((i) => !current(i))),
  new Set(refresh.map((r) => r.id))
);
for (const row of refresh) {
  chosen.set(row.id, row);
}
const rows = ids.map((i) => {
  const r = chosen.get(i);
  ensure(current(i), `Stale source or mutation ${i}`);
  ensure.equal(r.verdict, "caught");
  ensure.equal(r.control.ok, true);
  ensure.equal(r.mutated.ok, false);
  ensure(r.control.n > 0 && r.control.n === r.mutated.n);
  ensure.equal(r.control.hash, r.mutated.hash);
  ensure.deepEqual(r.control.failures, []);
  ensure(
    r.mutated.failures.length > 0 && r.mutated.failures.length <= r.mutated.n
  );
  ensure(r.mutated.failures.every((x: string) => x.trim().length > 0));
  return [i, "mutation"] as const;
});
ensure(await verifyPartition(ids, rows));
ensure(!(await verifyPartition(ids, rows.slice(1))));
const duplicate = rows[1];
ensure(duplicate);
ensure(!(await verifyPartition(ids, [...rows.slice(1), duplicate])));
const universal = await evalLion([
  "begin",
  [
    "define",
    "p",
    [
      "proof/prove",
      [
        "quote",
        ["and", ["<", "covered", "total"], ["<", ["-", "total", "covered"], 1]],
      ],
    ],
  ],
  [
    "and",
    ["object/get", "p", "proved"],
    ["proof/valid?", ["object/get", "p", "proof"]],
  ],
]);
ensure.equal(universal, true);
console.log(
  JSON.stringify({
    catalog: ids.length,
    original: original.length,
    cleanFirstPass: original.length - uncredited.length,
    disputed: disputes.length,
    refreshed: refresh.length,
    caught: rows.length,
    partition: true,
    omissionSensitive: universal,
  })
);
