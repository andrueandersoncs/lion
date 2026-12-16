import { expect, it } from "@effect/vitest";
import { createSession } from "@lionlang/core";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { sample, scale } from "./scale.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));

// Independently enumerate only the prefixes that can be visited. The initial
// descent reaches the unique producer. On return to a shorter prefix only its
// unused later siblings through that producer can improve the incumbent.
function trace(target, cuts) {
  const xs = Array.from({ length: target + 1 }, (_, i) => i);
  const paths = [[]];
  if (cuts) {
    paths.push([target]);
  } else {
    for (const i of xs) {
      paths.push(xs.slice(0, i + 1));
    }
    for (let i = target - 1; i >= 0; i--) {
      for (const j of xs.slice(i + 1)) {
        paths.push([...xs.slice(0, i), j]);
      }
    }
  }
  return paths.map((path) => ({
    path,
    state: path.at(-1) === target ? "goal" : "open",
    failed: -1,
  }));
}

function check(result, target, budget, fast) {
  const all = trace(target, fast);
  const prefix = all.slice(0, budget);
  const optimal = all.length <= budget;
  const path = prefix.findLast((x) => x.state === "goal")?.path;
  expect(result.verified).toBe(true);
  expect(result.cuts).toBe(fast && optimal);
  expect(result.path).toEqual(path?.map(String) ?? null);
  expect(result.cost).toBe(path?.length ?? null);
  expect(result.visits).toBe(prefix.length);
  expect(result.status).toBe(optimal ? "optimal" : "incomplete");
  expect(result.replay).toEqual(
    optimal ? { goal: true, rows: [{ x: target, v: "K" }] } : null
  );
  if (result.trace) {
    expect(result.trace).toEqual(prefix);
  }
}

let report;
beforeAll(() => {
  report = scale(createSession);
  expect(report.difference).toBe(true);
  expect(report.actions).toBe(12);
  expect(report.budgets.map((x) => x.budget)).toEqual([
    0, 1, 2, 12, 13, 78, 79,
  ]);
  for (const row of report.budgets) {
    check(row.direct, 11, row.budget, true);
    expect(row.declarations).toEqual(row.direct);
    check(row.grouped, 11, row.budget, false);
    expect(row.directOnGrouped || row.groupedOnDirect).toBe(false);
  }
  const { plain, firstDirect, firstGrouped } = report.controls;
  check(plain, 11, 2, true);
  check(firstDirect, 0, 2, true);
  check(firstGrouped, 0, 2, false);
}, 60_000);

const cached = new Map();
it.prop(
  "the last open prefix cuts one visit before the first complete proof, with aggregate rules unused by the goal",
  { extra: int(3), index: int(6), short: Schema.Boolean, fast: Schema.Boolean },
  ({ extra, index, short, fast }) => {
    const n = 4 + extra;
    const target = index % n;
    const visits = fast ? 2 : 1 + ((target + 1) * (target + 2)) / 2;
    const budget = visits - Number(short);
    const mode = fast ? "direct" : "grouped";
    const key = JSON.stringify([n, target, budget, mode]);
    if (!cached.has(key)) {
      cached.set(key, sample(createSession, n, target, budget, mode));
    }
    check(cached.get(key), target, budget, fast);
  },
  options
);
