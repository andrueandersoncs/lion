import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { Effect } from "effect";
import { WaitingError } from "../../../packages/core/src/errors/evaluation.ts";
import { isWriting } from "../../../packages/core/src/evaluation/asking.ts";
import { safeStdlib } from "../../../packages/core/src/index.ts";
import { A, at, branch, check, cond, show, start, wrap } from "./forms.mjs";

// The only intervention is the same local change as TRACE.defer.
const env = {
  ...safeStdlib,
  "proof/valid?": (...args) =>
    Effect.flatMap(isWriting, (w) =>
      w
        ? Effect.fail(new WaitingError({ value: null }))
        : safeStdlib["proof/valid?"](...args)
    ),
};
const origins = [0, 1];
const waiting = origins.map((o) => start(o, env));
const set = (t, x) => wrap([t === 1 ? 0 : 2], x);
const delay = cond(A, true, true);
const rebase = (o, x) => set(o, cond(delay, x, false));
const all = [
  false,
  true,
  [false, false],
  [false, true],
  [true, false],
  [true, true],
];
const ready = (x) => typeof x === "boolean";
const make = (x) => (ready(x) ? x : cond(A, x[1], x[0]));
const reps = all.flatMap((u) => all.map((v) => cond(check, make(v), make(u))));
// Compare each observation directly with the Lean definitions. Any missing
// result, unexpected axiom, warning or incomplete proof fails this run.
const [certificates, rows] = [[], []];
const output = execFileSync(
  "lean",
  ["--run", `${import.meta.dir}/Context.lean`],
  { encoding: "utf8" }
);
for (const line of output.trimEnd().split("\n")) {
  if (/^[01]{12}$/.test(line)) {
    rows.push(line);
  } else {
    ok(
      /^'Lion\.[A-Za-z.]*' (does not depend on any axioms|depends on axioms: \[(propext|Quot\.sound|propext, Quot\.sound)\])$/.test(
        line
      ),
      line
    );
    certificates.push(line);
  }
}
equal(certificates.length, 15);
equal(rows.length, 36 + 72 + 36 ** 3);
const tableDigest = createHash("sha256").update(rows.join("\n")).digest("hex");
let cursor = 0;
const metrics = {
  representatives: reps.length,
  conditionalCases: 0,
  editCases: 0,
  distinctNative: 0,
  distinctWaiting: 0,
  nativeErrors: 0,
  waitingErrors: 0,
  rebaseErrors: 0,
  missedPairs: 0,
};
const failures = {};
function compare(key, actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    return;
  }
  failures[key] ??= { label, actual, expected };
  metrics[key]++;
}
const probes = (o, x) => ({
  no: set(0, x),
  yes: set(1, x),
  tag: set(1 - o, branch(x)),
});
const expected = (bits) => ({
  no: bits[0] === "1",
  yes: bits[1] === "1",
  tag: bits[2] === "1",
});
const signatures = [],
  fixed = [];
function inspect(expr, label, basis = false) {
  const bits = rows[cursor++];
  const full = [],
    simple = [];
  for (const o of origins) {
    const questions = probes(o, expr);
    const native = at[o](questions);
    const waited = waiting[o](questions);
    compare("nativeErrors", native, expected(bits.slice(6 * o)), label);
    compare("waitingErrors", waited, expected(bits.slice(6 * o + 3)), label);
    if (basis) {
      const observed = at[0](
        Object.fromEntries(
          Object.entries(questions).map(([k, x]) => [k, rebase(o, x)])
        )
      );
      compare("rebaseErrors", observed, native, label);
      full.push(observed);
      simple.push(waited);
    }
  }
  if (basis) {
    signatures.push(JSON.stringify(full));
    fixed.push(JSON.stringify(simple));
  }
}
for (const [i, x] of reps.entries()) {
  inspect(x, [i], true);
  for (const t of origins) {
    inspect(set(t, x), [i, t]);
    metrics.editCases++;
  }
}
metrics.distinctNative = new Set(signatures).size;
metrics.distinctWaiting = new Set(fixed).size;
for (const [i, v] of signatures.entries()) {
  metrics.missedPairs += signatures.slice(0, i).filter((x) => x === v).length;
}
for (const [i, g] of reps.entries()) {
  for (const [j, t] of reps.entries()) {
    for (const [k, e] of reps.entries()) {
      inspect(cond(g, t, e), [i, j, k]);
      metrics.conditionalCases++;
    }
  }
}
for (const o of origins) {
  for (const run of [at[o], waiting[o]]) {
    equal(run(A), Boolean(o));
    equal(run(check), Boolean(o));
  }
}
ok(new Set(reps.map((x) => JSON.stringify(x))).size === 36);
equal(cursor, rows.length);
show(metrics);
show({ certificates, tableDigest, rows: cursor, observations: cursor * 12 });
show({
  failures,
  signatures: signatures.map((s, i) => ({
    i,
    raw: JSON.parse(s),
    after: JSON.parse(fixed[i]),
  })),
});
