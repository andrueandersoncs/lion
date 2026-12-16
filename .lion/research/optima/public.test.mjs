import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { makeTrue, verifyChange } from "../../../packages/core/src/index.ts";
import { digest } from "../../../packages/core/src/modules/planning/runtime.ts";
import { enumerate, publicPlans } from "./public.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const price = Schema.Literals([1, 2, 3]);
const bit = Schema.Literals([0, 1, 2, 3]);

let request, proposal;
beforeAll(() => {
  const report = publicPlans();
  expect(report.metrics).toEqual({
    independent: true,
    common: true,
    order: true,
    damage: true,
  });
  expect(report.cross).toEqual({
    original: { both: false },
    optimizer: { original: true, both: false },
    checker: { original: false, both: true },
  });
  expect(report.builds.original.steps).toEqual({
    make: 696,
    verify: 421,
    replay: 529,
  });
  expect(report.builds.both.steps).toEqual({
    make: 705,
    verify: 430,
    replay: 547,
  });
  expect(report.oracle.tied.winners).toEqual([[0], [1]]);
  expect(report.oracle.strict.lowFirst).toEqual({
    first: { choice: [1], cost: 3 },
    outside: { choice: [1, 3], cost: 16 },
    leastOutside: 1,
    passes: true,
  });
  expect(report.oracle.guarded.lowFirst).toEqual({
    first: { choice: [3], cost: 13 },
    outside: { choice: [2], cost: 11 },
    leastOutside: 1,
    passes: false,
  });
  expect(report.attacks.hiddenEarlier.replay.message).toBe(
    "Missing optimal tie"
  );
  expect(report.attacks.later.replay.message).toBe(
    "Earlier optimal continuation"
  );
  request = {
    ...report.strict,
    program: ["begin", ["relation", "on", ["i"]]],
    revision: "optima",
  };
  proposal = makeTrue(request);
  expect(verifyChange(request, proposal)).toBe(true);
}, 120_000);

it.prop(
  "ordered choices across four positive writes agree with enumerating all 16 subsets, even when the goal names a later edit first",
  {
    a: price,
    b: price,
    c: price,
    d: price,
    i: bit,
    j: bit,
  },
  ({ a, b, c, d, i, j }) => {
    const costs = [a, b, c, d],
      targets = i === j ? [i] : [i, j];
    const oracle = enumerate(costs, targets);
    expect(oracle.accepted).toBe(i === j ? 8 : 12);
    const problem = {
      ...request,
      actions: request.actions.map((act, k) => ({ ...act, cost: costs[k] })),
      goal: ["or", ...targets.map((k) => ["on", k])],
    };
    const plan = makeTrue(problem);
    expect(plan.coverage.cuts).toBeDefined();
    expect(plan.cost).toBe(oracle.cost);
    expect(plan.visits.at(-1).path).toEqual(oracle.winners[0]);
    expect(verifyChange(problem, plan)).toBe(true);
  },
  options
);

it.prop(
  "recomputing the digest cannot hide a missing or duplicated coverage step or a false visit",
  {
    index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
    what: Schema.Literals(["omit", "duplicate", "path"]),
  },
  ({ index, what }) => {
    const { digest: _, ...body } = structuredClone(proposal);
    const reasons = body.coverage.proof.because;
    expect(reasons).toHaveLength(10);
    if (what === "omit") {
      reasons.splice(index, 1);
    } else if (what === "duplicate") {
      reasons[index] = reasons[(index + 1) % reasons.length];
    } else {
      body.visits.at(-1).path = [1 + index];
    }
    const altered = { ...body, digest: digest(body) };
    expect(altered.digest).not.toBe(proposal.digest);
    expect(verifyChange(request, altered)).toBe(false);
  },
  options
);
