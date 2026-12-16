import { expect, it } from "@effect/vitest";
import { evalLionSync, safeStdlib } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { collection, extrema, native } from "./native.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const integer = Schema.Int.check(
  Schema.isBetween({ minimum: -512, maximum: 512 })
);

beforeAll(() => {
  const report = native(evalLionSync);
  expect(report.errors).toEqual([]);
  expect(report).toMatchObject({
    all: true,
    mixed: true,
    collect: true,
    unsupported: true,
  });
  const installed = Object.entries(safeStdlib)
    .filter(([k, fn]) => k.startsWith("aggregate/") && typeof fn === "function")
    .map(([k]) => k.slice("aggregate/".length));
  expect(installed).toHaveLength(21);
  expect(Object.keys(report.coverage).sort()).toEqual(installed.sort());
  expect(installed.filter((k) => report.coverage[k].gate)).toHaveLength(11);
  for (const [mode, example] of Object.entries(report.pairs)) {
    expect(example.cases).toBe(["two", "inherited"].includes(mode) ? 2 : 1);
    expect(example.matches).toHaveLength(2);
    expect(example.row).toEqual({ lo: 1, hi: 2 });
  }
  // A generic failure cannot count as a correctly classified refusal.
  const damaged = native((p) => {
    if (JSON.stringify(p).includes('"aggregate/union"') && p.at(-1).proof) {
      throw new Error("unknown failure");
    }
    return evalLionSync(p);
  });
  expect(damaged.errors.map((e) => e.name)).toEqual(["union"]);
  expect(damaged.unsupported).toBe(false);
  expect(damaged.all).toBe(false);
}, 60_000);

// Intentionally characterizes the current proof generator's excess claims.
// Both implications should be revisited when induction reasons over groups.
function observed(p, expected, proved, fits) {
  const r = evalLionSync(p);
  expect(r.rows).toEqual([expected]);
  expect(r.why.fact).toEqual(["best", ...Object.values(expected)]);
  expect(r.fits).toBe(fits);
  expect(r.proof.proved).toBe(proved);
  expect(r.valid).toBe(proved);
  expect(r.bound).toBe(proved);
  expect(r.wrong).toBe(false);
}

it.prop(
  "all generated rows have ordered bounds, while the current proof also accepts equality with distinct winners",
  {
    mode: Schema.Literals([
      "one",
      "two",
      "join",
      "filter",
      "inherited",
      "given",
    ]),
    op: Schema.Literals([
      "=",
      "number/lessThanOrEqualTo",
      "number/greaterThan",
    ]),
    x: integer,
    y: integer,
    equal: Schema.Boolean,
  },
  ({ mode, op, x, y, equal }) => {
    const second = equal ? x : y;
    const lo = Math.min(x, second),
      hi = Math.max(x, second);
    const proved = op !== "number/greaterThan";
    observed(
      extrema(mode, x, second, op),
      { lo, hi },
      proved,
      op === "=" ? lo === hi : proved
    );
  },
  options
);

it.prop(
  "list length limits apply to the full multiplicity or distinct multiplicity, while induction uses a singleton",
  {
    kind: Schema.Literals(["collect", "unique"]),
    values: Arbitrary.array(Arbitrary.schema(integer), {
      minLength: 1,
      maxLength: 6,
    }),
    repeat: Schema.Boolean,
    limit: Schema.Literals([0, 1, 2, 4]),
  },
  ({ kind, values, repeat, limit }) => {
    const entries = repeat ? [...values, values[0]] : values;
    const items = kind === "unique" ? [...new Set(entries)] : [...entries];
    const answer = items.sort((a, b) => a - b);
    observed(
      collection(kind, entries, limit),
      { answer },
      limit >= 1,
      answer.length <= limit
    );
  },
  options
);
