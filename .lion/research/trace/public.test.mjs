import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import {
  createDatabase,
  evalLionSync,
} from "../../../packages/core/src/index.ts";
import { patch, publicLimits } from "./public.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const src = readFileSync(
  "packages/core/src/modules/planning/make-true.ts",
  "utf8"
);
const database = createDatabase();
const run = (expr, maxSteps) =>
  evalLionSync(expr, { database, limits: { maxSteps } });
const input = [
  "quote",
  {
    actions: [0, 1].map((i) => ({
      cost: 1,
      edit: ["fact", ["on", i]],
      id: String(i),
    })),
    goal: ["or", ["on", 0], ["on", 1]],
    budget: 2,
    preserve: [],
  },
];
const relation = ["relation", "on", ["i"]];
const make = ["plan/make-true", input];
let calls, exprs, values;

beforeAll(async () => {
  const report = await publicLimits();
  expect(report).toMatchObject({
    order: ["native", "candidate", "repeat"],
    status: "optimal",
    cost: 1,
    values: true,
    threshold: true,
    repeat: true,
    visits: [
      { path: [], state: "open" },
      { path: [0], state: "goal" },
    ],
  });
  run(relation);
  const p = run(make);
  expect(p.visits).toEqual(report.visits);
  expect(p.witness.steps.map((s) => s.action)).toEqual([input[1].actions[0]]);
  expect(p.coverage).toMatchObject({
    proved: true,
    valid: true,
    obligations: 1,
  });
  const evidence = ["quote", p];
  exprs = {
    make,
    verify: ["plan/verify?", input, evidence],
    replay: ["plan/replay", input, evidence, ["quote", p.digest]],
  };
  values = {
    make: p,
    verify: true,
    replay: ["begin", relation, ["fact", ["on", 0]]],
  };
  calls = report.calls;
  for (const [name, expr] of Object.entries(exprs)) {
    const { op, steps, boundary } = calls[name];
    expect(op).toEqual(expr[0]);
    expect(steps[1]).toBe(steps[0]);
    expect(steps[2]).toBeGreaterThan(steps[0]);
    expect(boundary[1]).toEqual(boundary[0]);
    expect(boundary[2]).toContainEqual(
      expect.objectContaining({ cap: steps[0], ok: false })
    );
    for (const [i, n] of steps.entries()) {
      expect(boundary[i].slice(-3)).toEqual([
        { cap: n - 1, ok: false, actual: n },
        { cap: n, ok: true },
        { cap: n + 1, ok: true },
      ]);
    }
  }
});

it.prop(
  "prior calls debit the same public step account as search, verification and replay",
  {
    name: Schema.Literals(["make", "verify", "replay"]),
    prior: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 })),
    spare: Schema.Literals([-1, 0, 1]),
  },
  ({ name, prior, spare }) => {
    const prefix = Array.from({ length: prior }, () => ["number/add", 0, 1]);
    const need = calls[name].steps[0] + prior;
    const attempt = () => run(["begin", ...prefix, exprs[name]], need + spare);
    if (spare < 0) {
      expect(attempt).toThrow(
        expect.objectContaining({
          _tag: "ResourceLimitError",
          limit: "steps",
          limitValue: need - 1,
          actual: need,
        })
      );
    } else {
      expect(attempt()).toEqual(values[name]);
    }
  },
  options
);

it.prop(
  "a missing or duplicated insertion point cannot silently leave native checks in a rival",
  {
    which: Schema.Literals(["candidate", "repeat"]),
    anchor: Schema.Literals([
      "const certify =",
      "const present =",
      'import search from "./make-true.json" with { type: "json" };',
      "reconstruct(p, world, visits)",
      "reconstruct(current, world, proposal.visits)",
    ]),
  },
  ({ which, anchor }) => {
    expect(patch(src, "native")).toBe(src);
    expect(() => patch(src.replace(anchor, ""), which)).toThrow();
    expect(() => patch(src + anchor, which)).toThrow();
    const changed = patch(src, which);
    const name = which === "candidate" ? "reconstruct" : "repeat";
    expect(changed).toContain(`${name}(runtime, p, world, visits)`);
    expect(changed).toContain(
      `${name}(runtime, current, world, proposal.visits)`
    );
  },
  options
);
