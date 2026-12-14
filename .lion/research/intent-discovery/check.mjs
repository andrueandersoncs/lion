// Read-only loader for the session at T17. No prior test log, prose or user
// endorsement is admitted as a verified check. Run with Bun from the repo root.
import {
  strictEqual as eq,
  ok,
  deepStrictEqual as same,
} from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLion, loadDatabase } from "@lionlang/core";
import { quoteFactTuple } from "../../../packages/factory/src/ofs-loader.ts";
import { digest } from "../../../packages/factory/src/plan-world.ts";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const load = (name) => read(join(import.meta.dirname, `${name}.lion.json`));
const universe = load("universe");
eq(universe[0], "quote");
const { slots, hashes } = universe[1];
const scope = digest(universe);
const revision = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const model = load("model");
eq(digest(model), hashes.model, "Rules differ from this session");
const db = await loadDatabase(model);
const evaluate = (expr) => evalLion(expr, { database: db });
const fact = (...rows) => ["fact", ...rows.map(quoteFactTuple)];
const facts = [];
const supplied = [];
for (const key of ["sources", "entries"]) {
  const file = load(key);
  eq(
    digest(file),
    hashes[key],
    `Changed ${key}. Preserve the previous scope and review the new one.`
  );
  eq(file[0], "begin");
  eq(file[1][0], "fact");
  eq(file.length, 2);
  for (const [relation, ...args] of file[1].slice(1)) {
    const row = [
      relation,
      ...args.map(([op, s]) => {
        eq(op, "quote");
        ok(typeof s === "string" && s.trim());
        return s;
      }),
    ];
    supplied.push(row);
  }
}
const rows = (key) => supplied.filter(([name]) => name === key);
const unique = (values) => eq(new Set(values).size, values.length);
unique(supplied.map(digest));
for (const r of ["discussion", "message", "passage", "entry", "annotation"]) {
  unique(rows(r).map((row) => row[1]));
}
unique(rows("message").map((row) => row[3]));
const normalize = (s) =>
  s
    .replaceAll(/^\d+[.] /gm, "")
    .replaceAll(/Annotation \d+/g, "")
    .replaceAll(/[^a-zA-Z0-9]/g, "")
    .toLowerCase();
for (const [_, part, , target, selection] of rows("annotation")) {
  const origin = rows("passage")
    .filter((row) => row[2] === target)
    .map((row) => row[3])
    .join(" ");
  ok(
    normalize(origin).includes(normalize(selection)),
    `Selection mismatch at ${part}`
  );
}
const decisions = JSON.parse(
  execFileSync(
    "git",
    ["show", "6ed0e8d13:.lion/decisions/intent-discovery.json"],
    { encoding: "utf8" }
  )
).decisions.filter((d) => slots.decision.includes(d.id));
eq(digest(decisions), hashes.decisions, "Changed historical decisions");
const counts = {};
for (const [kind, ids] of Object.entries(slots)) {
  unique(ids);
  ok(ids.length);
  counts[kind] = ids.length;
  for (const id of ids) {
    facts.push(["inventory", kind, id]);
  }
}
for (const d of decisions) {
  facts.push(["decision_record", d.id, d.title, d.origin, digest(d)]);
}
await evaluate(fact(...facts, ...supplied, ["basis", scope, revision]));
const report = await evaluate(load("report"));
same(report.gaps, []);
eq(report.proved, true);
eq(report.valid, true);
same(report.ready, []);
eq(report.missingChecks, 2 * report.implementation.length);
eq(
  report.context.length + report.implementation.length + report.review.length,
  counts.entry
);
const results = {};
const retract = (row) => ["retract", quoteFactTuple(row)];
const counterexample = async (key, change, group, id) => {
  const missing = await evaluate([
    "assuming",
    change,
    ["find", "?id", ["catalog_error", "?reason", ["quote", group], "?id"]],
  ]);
  ok(missing.includes(id), key);
  results[key] = id;
};
await counterexample(
  "turn",
  retract(rows("discussion").find((r) => r[1] === "T09")),
  "turn",
  "T09"
);
await counterexample(
  "message",
  retract(rows("message").find((r) => r[1] === "T17.00")),
  "message",
  "T17.00"
);
await counterexample(
  "passage",
  retract(["cites", "coverage", "u17"]),
  "passage",
  "u17"
);
await counterexample(
  "overlap",
  fact(["category", "target", "context"]),
  "entry",
  "autonomy"
);
const sole = rows("cites").filter((r) => r[2] === "a18");
await counterexample(
  "annotation",
  ["retract", ...sole.map(quoteFactTuple)],
  "annotation",
  slots.annotation[17]
);
await counterexample(
  "decision",
  retract(
    facts.find((r) => r[0] === "decision_record" && r[1].endsWith("009"))
  ),
  "decision",
  "DEC-DISCOVERY-009"
);
await counterexample(
  "entry",
  retract(rows("entry").find((r) => r[1] === "events")),
  "entry",
  "events"
);
await counterexample(
  "orphan",
  fact(["cites", "authority", "nonexistent"]),
  "citation",
  "nonexistent"
);
await counterexample(
  "authority",
  fact(["resolution", "DEC-DISCOVERY-009", "r10.10", "example"]),
  "resolution",
  "DEC-DISCOVERY-009"
);
const missing = async (...checks) =>
  await evaluate([
    "assuming",
    fact(...checks),
    ["find", "?s", ["missing_check", "autonomy", "?s"]],
  ]);
const pos = [
  "verified_check",
  "autonomy",
  "positive",
  scope,
  revision,
  "synthetic pass",
];
const neg = [
  "verified_check",
  "autonomy",
  "negative",
  scope,
  revision,
  "synthetic rejection",
];
same(await missing(pos), ["negative"]);
same(await missing(pos, neg), []);
same(await missing(pos, neg.with(4, "stale")), ["negative"]);
same(await missing(pos.with(3, "wrong scope"), neg), ["positive"]);
const held = await evaluate([
  "assuming",
  fact(pos, neg, ["challenge_open", "autonomy", "objection"]),
  ["find", "?reason", ["unsettled", "autonomy", "?reason"]],
]);
same(held, ["challenge"]);
const key = process.argv[2];
const data = [];

const summary = {
  scope,
  counts,
  proved: report.proved,
  valid: report.valid,
  gaps: report.gaps,
  implementation: report.implementation.length,
  review: report.review,
  context: report.context.length,
  missingChecks: report.missingChecks,
  ready: report.ready,
  detected: results,
  held,
};
if (key) {
  const ids = rows("entry").filter(
    (row) =>
      row[1] === key ||
      row[3] === key ||
      rows("concerns").some((r) => r[1] === row[1] && r[2] === key) ||
      rows("cites").some((r) => r[1] === row[1] && r[2] === key)
  );
  ok(ids.length, "Supply an item, a kind, a passage or a full decision ID");
  for (const [, id, area, kind, statement, positive, negative] of ids) {
    const sources = await evaluate([
      "query",
      ["source_link", id, "?part", "?message", "?turn"],
    ]);
    const links = await evaluate(["find", "?d", ["concerns", id, "?d"]]);
    const resolutions = await evaluate([
      "find",
      { decision: "?d", source: "?p", meaning: "?m" },
      ["and", ["concerns", id, "?d"], ["resolution", "?d", "?p", "?m"]],
    ]);
    data.push({
      id,
      area,
      kind,
      statement,
      positive,
      negative,
      sources,
      links,
      resolutions,
    });
  }
  console.log(JSON.stringify(data, null, 2));
} else {
  console.log(JSON.stringify(summary));
}
