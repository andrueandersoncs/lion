import { deepStrictEqual as equal } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";

const run = (file, args = [], env = process.env) =>
  execFileSync("bun", [file, ...args], { env, encoding: "utf8" });
export function probe(file, prior = null) {
  const rows = [];
  const counts = [0, 7, 8, 9, 97, 98, 99];
  for (const mode of ["anonymous", "named"]) {
    let previous = prior;
    for (const n of counts) {
      for (const factOrder of ["forward", "reverse"]) {
        const env = {
          ...process.env,
          LION_TEST_PRIOR: previous ? JSON.stringify(previous) : "",
        };
        const data = JSON.parse(run(file, [String(n), mode, factOrder], env));
        if (!previous) {
          previous = data.proof;
        }
        rows.push({ ...data, factOrder });
      }
    }
  }
  return rows;
}
export const compact = ({
  n,
  mode,
  names,
  factOrder,
  order,
  accepted,
  fresh,
}) => ({ n, mode, names, factOrder, order, accepted, fresh });
if (import.meta.main) {
  const rows = probe(join(import.meta.dir, "session.mjs"));
  const orders = (mode) =>
    new Set(rows.filter((r) => r.mode === mode).map((r) => r.order)).size;
  const anonymous = rows.filter(
    (r) => r.mode === "anonymous" && r.factOrder === "forward"
  );
  const fixed = run(join(import.meta.dir, "leaves.mjs"), ["--fixed"])
    .trim()
    .split("\n")
    .map(JSON.parse);
  const [stats, { totals }] = fixed;
  equal(stats.observations, 9120);
  const mismatches = rows.filter(
    (r) =>
      r.factOrder === "reverse" &&
      r.order !==
        rows.find(
          (s) => s.mode === r.mode && s.n === r.n && s.factOrder === "forward"
        ).order
  );
  const outcomes = {
    sameSnapshot: anonymous.every((r) =>
      same(r.snapshot, anonymous[0].snapshot)
    ),
    anonymousOrders: orders("anonymous"),
    predictedOrderErrors: rows.filter(
      (r) => r.order !== (r.names[0] < r.names[1] ? "ab" : "ba")
    ).length,
    oldProofRejected: anonymous.some((r) => r.accepted === false),
    namedOrders: orders("named"),
    factOrderErrors: mismatches.length,
    freshErrors: rows.filter((r) => !r.fresh).length,
    fixedRebuildErrors: stats.rebuildErrors,
    fixedClassErrors: stats.classErrors,
    fixedIntervalErrors: stats.intervalErrors,
    fixedCoreErrors: stats.coreErrors,
    fixedPrefixErrors: stats.prefixErrors,
  };
  console.log(JSON.stringify(outcomes));
  console.log(
    JSON.stringify({ rows: rows.map(compact), fixed: stats, totals })
  );
  console.log(
    JSON.stringify({
      snapshot: anonymous[0].snapshot,
      before: anonymous[0].proof,
      after: anonymous[2].proof,
    })
  );
}
