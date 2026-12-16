import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { inventory } from "../requests/inventory.mjs";
import { basis } from "./basis.mjs";
import { collections } from "./collections.mjs";
import { probe } from "./probe.mjs";
import { scalars } from "./scalars.mjs";

const bind = (expr) => ["begin", ["define", "answer", expr], "answer"];
const wrap = (programs, f) =>
  Object.fromEntries(
    Object.entries(programs).map(([name, expr]) => [name, f(expr)])
  );
const all = { ...basis, ...collections, ...scalars };
const names = Object.keys(all).sort();
const installed = inventory();
invariant.deepEqual(installed.errors, []);
invariant.deepEqual(names, installed.sets.namedCallOverlap);
invariant.equal(
  [basis, collections, scalars].flatMap(Object.keys).length,
  names.length
);
const direct = await probe(all);
const staged = await probe(wrap(all, bind));
const fails = (rows, key) =>
  [...new Set(rows.filter((x) => !x[key]).map((x) => x.name))].sort();
const summary = (records) => ({
  attempts: records.length,
  bypassed: fails(records, "reached"),
  failures: fails(records, "pass"),
  pass: records.filter((r) => r.pass).length,
  errors: records
    .flatMap((r) => [r.positive, r.negative])
    .filter((r) => r.error).length,
  sha256: createHash("sha256").update(JSON.stringify(records)).digest("hex"),
});
const raw = summary(direct),
  forced = summary(staged);
invariant.equal(direct.length, 3 * names.length);
invariant.equal(staged.length, direct.length);
for (const [i, test] of staged.entries()) {
  const other = direct[i];
  invariant.equal(test.name, other.name);
  invariant.equal(test.n, other.n);
  invariant.deepEqual(test.plain, other.plain);
  invariant.deepEqual(test.plain.observed, []);
  invariant.ok(!("error" in test.plain));
  invariant.equal(test.reached, true);
  for (const r of [test, other]) {
    if (test.pass) {
      invariant.deepEqual(r.positive.ok, []);
      invariant.deepEqual(r.negative.ok, [{ x: r.n }]);
    } else {
      for (const side of [r.positive, r.negative]) {
        invariant.equal(side.error, "LogicError");
        invariant.match(side.message, /infinitely many/);
      }
    }
  }
}
invariant.deepEqual(raw.bypassed, [
  "array/make",
  "func/partial",
  "schema/fits?",
]);
invariant.deepEqual(forced.failures, ["array/range", "time/fromParts"]);
const limited = Object.fromEntries(
  forced.failures.map((name) => [name, bind(all[name])])
);
const high = (expr) => [
  "cond",
  [["number/lessThan", "x", 3], expr],
  ["else", 0],
];
const both = (expr) =>
  high(["cond", [["number/greaterThan", "x", -1], expr], ["else", 0]]);
const upper = await probe(wrap(limited, high));
const bounded = await probe(wrap(limited, both));
for (const [i, r] of bounded.entries()) {
  invariant.deepEqual(r.plain, upper[i].plain);
  invariant.deepEqual(
    r.plain,
    staged.find((t) => t.name === r.name && t.n === r.n).plain
  );
  invariant.ok(r.reached && upper[i].reached);
  invariant.equal(upper[i].pass, false);
  invariant.equal(r.pass, r.name === "time/fromParts");
}
const dispatch = Object.fromEntries(
  names.map((name) => [
    name,
    staged
      .filter((r) => r.name === name)
      .map((r) => [
        r.n,
        r.plain.ok,
        r.positive.observed,
        r.negative.observed,
        r.pass,
      ]),
  ])
);
const result = {
  attempted: names.length,
  passing: names.length - forced.failures.length,
  raw,
  forced,
  upper: summary(upper),
  bounded: summary(bounded),
  dispatch,
};
console.log(JSON.stringify(result));
