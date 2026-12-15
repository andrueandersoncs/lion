// Compare alternatives that agree on the two marginal sets. Only pair
// conditions that can hold in the same state, then project the answers.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fits, implies, verdict } from "./cover.mjs";
import { ask } from "./lion.mjs";

const report = readFileSync(
  new URL("transcript.jsonl", import.meta.url),
  "utf8"
)
  .trim()
  .split("\n")
  .map(JSON.parse);
const encode = (xs) => [...new Set(xs.map((x) => JSON.stringify(x)))].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const merge = (left, right) =>
  left.flatMap((a) =>
    right.flatMap((b) => {
      if (!fits(a.when, b.when)) {
        return [];
      }
      const when = [...a.when]
        .map((c, i) => (c === "?" ? b.when[i] : c))
        .join("");
      return [{ when, value: [a.value, b.value] }];
    })
  );
const summaries = [];
let collision;
for (const { name, fields } of report.filter((row) => row.fields)) {
  const { queries } = report.find((r) => r.name === name && r.queries);
  const rows = report.filter((r) => r.name === name && r.answers);
  for (const [i, a] of queries.entries()) {
    for (const b of queries.slice(i + 1)) {
      const q = [a.question, b.question];
      const joined = merge(a.paths, b.paths);
      const tuple = (row) => q.map((key) => row.answers[key]);
      const old = encode(rows.map(tuple));
      const states = rows.map((row) => {
        const cases = joined.filter((p) => implies(row.id, p.when));
        equal(
          cases.map((p) => p.value),
          [tuple(row)]
        );
        return { id: row.id, expected: tuple(row), observed: cases[0].value };
      });
      const m = {
        name,
        q,
        paths: joined.length,
        pairs: 0,
        oldChecks: 0,
        invented: 0,
        invalidReuse: 0,
        missedNo: 0,
        joinedErrors: 0,
        verdictErrors: 0,
      };
      for (const [j, l] of states.entries()) {
        for (const r of states.slice(j + 1)) {
          m.pairs++;
          const expected = encode([l.expected, r.expected]);
          const observed = encode([l.observed, r.observed]);
          const separate = encode(
            [l.expected[0], r.expected[0]].flatMap((x) =>
              [l.expected[1], r.expected[1]].map((y) => [x, y])
            )
          );
          if (!same(expected, separate)) {
            m.invented++;
          }
          if (!same(expected, observed)) {
            m.joinedErrors++;
          }
          for (const key of old) {
            m.oldChecks++;
            const v = JSON.stringify(l.expected) === key,
              w = JSON.stringify(r.expected) === key;
            const actual = v === w ? (v ? "yes" : "no") : "unknown";
            if (verdict(observed, key) !== actual) {
              m.verdictErrors++;
            }
            const projected = verdict(separate, key);
            if (projected === "yes" && actual !== "yes") {
              m.invalidReuse++;
            }
            if (projected !== "no" && actual === "no") {
              m.missedNo++;
            }
          }
        }
      }
      summaries.push(m);
      if (name === "authority") {
        const old = [true, true];
        const ids = [
          ["1101110", "1110110"],
          ["1100110", "1111110"],
        ];
        const lion = ask(fields, joined, [old], ids);
        const alternatives = ids.map((set, i) => {
          const pairs = set.map((id) => tuple(rows.find((r) => r.id === id)));
          const columns = [0, 1].map((j) =>
            [...new Set(pairs.map((t) => t[j]))].sort()
          );
          const expected = verdict(encode(pairs), JSON.stringify(old));
          const ok =
            same(encode(lion[i].values), encode(pairs)) &&
            same(lion[i].decision, { ready: false, reuse: [expected] });
          return { ids: set, pairs, columns, expected, lion: lion[i], ok };
        });
        collision = { fields, q, old, alternatives };
      }
    }
  }
}
ok(collision);
const [first, second] = collision.alternatives;
const totals = Object.fromEntries(
  Object.keys(summaries[0])
    .filter((k) => typeof summaries[0][k] === "number")
    .map((k) => [k, summaries.reduce((s, row) => s + row[k], 0)])
);
const joint = {
  authorityCollision:
    same(first.columns, second.columns) &&
    !same(encode(first.pairs), encode(second.pairs)),
  sameMarginalsDifferentVerdict:
    same(first.columns, second.columns) &&
    first.expected === "no" &&
    second.expected === "unknown",
  marginalsInventOutcomes: totals.invented > 0,
  falsePositiveReuse: totals.invalidReuse,
  missedRejections: totals.missedNo > 0,
  joinedErrors: totals.joinedErrors,
  joinedVerdictErrors: totals.verdictErrors,
  lionCollisionErrors: collision.alternatives.filter((a) => !a.ok).length,
};
for (const row of [{ joint }, { totals }, collision, ...summaries]) {
  console.log(JSON.stringify(row));
}
