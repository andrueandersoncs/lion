// Run from the root with bun .lion/proofs/sufficiency/check.mjs
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { evalLionSync } from "@lionlang/core";
import { load as dependencies } from "./dependencies.mjs";
import { grants, holes, permissions, transfer } from "./logic.mjs";
import { load as shipments } from "./shipments.mjs";
import { expectedIds } from "./universe.mjs";
import { load as wal } from "./wal.mjs";

const read = (name) =>
  JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const determines = read("determines.lion.json"),
  minimal = read("minimal.lion.json"),
  protocol = read("protocol.json");
const quote = (value) => ["quote", value];
const at = (column, i) => ["array/at", ["object/get", "r", quote(column)], i];
const plain = (x) =>
  x === null ||
  typeof x === "boolean" ||
  typeof x === "string" ||
  Number.isSafeInteger(x) ||
  (Array.isArray(x) && x.every(plain));
const digest = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const select = (indices, xs) => indices.map((i) => xs[i]);
const stats = { wrongVerdicts: 0, badWitnesses: 0, coverageErrors: 0 };
function checker(indices, t) {
  const key = [
    "lambda",
    ["r"],
    ["array/make", ...indices.map((i) => at("features", i))],
  ];
  const answer = ["lambda", ["r"], at("answers", t)];
  return (ids, rows) =>
    evalLionSync([determines, quote(ids), quote(rows), key, answer]);
}
// Independent pair oracle. For two different desired answers a key must
// contain at least one field on which these two inputs differ.
function oracle(rows, t) {
  const cuts = new Set();
  for (const [i, a] of rows.entries()) {
    for (const b of rows.slice(i + 1)) {
      if (equal(a.answers[t], b.answers[t])) {
        continue;
      }
      let changed = 0;
      for (const [j, x] of a.features.entries()) {
        if (!equal(x, b.features[j])) {
          changed |= 1 << j;
        }
      }
      cuts.add(changed);
    }
  }
  const accepts = (mask) => [...cuts].every((c) => (c & mask) !== 0);
  const minimalKey = (mask) =>
    accepts(mask) &&
    !Array.from({ length: rows[0].features.length }, (_, i) => 1 << i).some(
      (bit) => mask & bit && accepts(mask ^ bit)
    );
  return { accepts, minimalKey };
}
const idsOf = (rows) => rows.map((r) => r.id);
function inspect(domain, t) {
  const { fields, targets, rows } = domain;
  const ids = expectedIds[domain.name];
  deepStrictEqual([...ids].sort(), idsOf(rows).sort());
  const { accepts, minimalKey } = oracle(rows, t);
  const expected = [],
    sufficient = [],
    witnesses = [];
  let coverageTests = 0;
  function expect(result, status) {
    coverageTests++;
    if (result.status !== status) {
      stats.coverageErrors++;
    }
  }
  for (let mask = 0; mask < 2 ** fields.length; mask++) {
    const indices = fields.flatMap((_, j) => (mask & (1 << j) ? [j] : []));
    const key = select(indices, fields);
    if (minimalKey(mask)) {
      expected.push(key);
    }
    const check = checker(indices, t);
    const result = check(ids, rows);
    deepStrictEqual(check([...ids].reverse(), rows), result);
    if (result.status !== (accepts(mask) ? "sufficient" : "insufficient")) {
      stats.wrongVerdicts++;
    }
    if (result.status === "sufficient") {
      sufficient.push(key);
      expect(check(ids, rows.slice(1)), "unknown");
      expect(check([...ids, "unseen"], rows), "unknown");
      expect(check(ids, []), "unknown");
      expect(check(ids, [rows[0], ...rows]), "unknown");
      expect(
        check(ids, [{ ...rows[0], id: "unseen" }, ...rows.slice(1)]),
        "unknown"
      );
    } else if (result.status === "insufficient") {
      const a = rows.find((r) => r.id === result.left),
        b = rows.find((r) => r.id === result.right);
      if (
        !(
          a &&
          b &&
          equal(select(indices, a.features), result.key) &&
          equal(select(indices, b.features), result.key) &&
          !equal(a.answers[t], b.answers[t]) &&
          equal(result.answers, [a.answers[t], b.answers[t]])
        )
      ) {
        stats.badWitnesses++;
      }
      expect(check(ids, [b, a]), "insufficient");
      witnesses.push({ fields: key, ...result });
    }
  }
  const minima = evalLionSync([minimal, quote(sufficient)]);
  deepStrictEqual(minima, expected);
  const distinctInputs = minima.map(
    (k) =>
      new Set(
        rows.map((r) =>
          JSON.stringify(
            select(
              k.map((f) => fields.indexOf(f)),
              r.features
            )
          )
        )
      ).size
  );
  return {
    name: domain.name,
    distinctInputs,
    target: targets[t],
    cases: ids.length,
    rowsHash: digest(rows),
    coverageTests,
    sufficient,
    minima,
    witnesses,
  };
}
const datasets = [
  await permissions(),
  grants(),
  holes(),
  await dependencies(),
  await shipments(),
  await wal(),
];
const reports = [];
for (const domain of datasets) {
  const { name, fields, targets, rows } = domain;
  strictEqual(new Set(idsOf(rows)).size, protocol.domains[name]);
  strictEqual(rows.length, protocol.domains[name]);
  for (const row of rows) {
    strictEqual(typeof row.id, "string");
    strictEqual(row.features.length, fields.length);
    strictEqual(row.answers.length, targets.length);
    ok(plain(row.features) && plain(row.answers));
  }
  for (const t of targets.keys()) {
    reports.push(inspect(domain, t));
  }
}
const target = (name) => reports.find((row) => row.target === name);
const determinesTarget = (name, ...key) =>
  target(name).sufficient.some((k) => equal(k, key));
const summary = {
  domainCount: datasets.length,
  keysTested: reports.reduce(
    (n, r) => n + r.sufficient.length + r.witnesses.length,
    0
  ),
  ...stats,
  historyRequired:
    target("reusePlan").minima.every((k) => k.includes("write")) &&
    determinesTarget("reusePlan", "write"),
  selectedReasonDeterminesCost: determinesTarget("cost", "reason"),
  namedProofDeterminesCertainty: determinesTarget("certain", "namedProof"),
  downstreamDeterminesDirect: determinesTarget("direct", "downstream"),
  supplierTotalsDetermineLinesWithRegion: determinesTarget(
    "selectedLines",
    "region",
    "supplierUnits"
  ),
  sufficientWalNext: target("nextCommitted").sufficient.length,
  sufficientWalLegal: target("allStepsLegal").sufficient.length,
  minimalShipmentTotalKeys: target("selectedUnits").minima.length,
  minimalShipmentDetailKeys: target("selectedLines").minima.length,
  witnesses: reports.reduce((n, r) => n + r.witnesses.length, 0),
  coverageTests: reports.reduce((n, r) => n + r.coverageTests, 0),
};
// Keep original domain counts separate from the two follow-up probes.
const measured = { ...stats };
const original = datasets.find((d) => d.name === "dependencies");
const expanded = {
  ...original,
  name: "expanded",
  rows: [...original.rows, ...(await dependencies(true)).rows],
};
const expandedDirect = inspect(expanded, 0);
deepStrictEqual(stats, measured);
const old = target("direct").minima;
const gaps = old.filter(
  (k) =>
    checker(
      k.map((f) => original.fields.indexOf(f)),
      0
    )(expectedIds.expanded, original.rows).status === "unknown"
);
const copies = transfer();
const plan = checker([0, 1, 2, 3, 4], 0)(["issuer", "other"], copies);
const followup = {
  oldPairsRefuted: old.filter((k) =>
    expandedDirect.witnesses.some((w) => equal(w.fields, k))
  ).length,
  expandedGraphMinimalSize: Math.min(
    ...expandedDirect.minima.map((k) => k.length)
  ),
  incompleteManifestUnknowns: gaps.length,
  otherDatabaseAccepts: copies[1].answers[0],
  sameFactsAndSelectedProof: equal(copies[0].features, copies[1].features),
  noWriteDeterminesTransfer: plan.status === "sufficient",
  minimalKeysWithoutReuseExist: reports.some((r) =>
    r.distinctInputs.includes(r.cases)
  ),
  minimalKeys: reports.reduce((n, r) => n + r.minima.length, 0),
  uniqueOnly: reports.reduce(
    (n, r) => n + r.distinctInputs.filter((x) => x === r.cases).length,
    0
  ),
  plan,
};
summary.statement = `Lion found ${summary.witnesses} counterexamples in ${summary.keysTested} checks on ${summary.domainCount} applications.`;
followup.statement = `After adding a possible edge, ${followup.oldPairsRefuted} pairs of fields failed. Of ${followup.minimalKeys} minimal keys in the first experiment, ${followup.uniqueOnly} were unique for every case.`;
console.log(JSON.stringify(summary));
console.log(JSON.stringify(followup));
console.log(JSON.stringify(expandedDirect));
for (const report of reports) {
  console.log(JSON.stringify(report));
}
deepStrictEqual(stats, {
  wrongVerdicts: 0,
  badWitnesses: 0,
  coverageErrors: 0,
});
