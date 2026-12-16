import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { check, live, sites, trial } from "./live.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const value = Schema.Int.check(Schema.isBetween({ minimum: -4, maximum: 4 }));
const site = Schema.Literals(sites);

it.prop(
  "a closed call and both polarities of the symbolic claim agree with the earliest integer hit or absence",
  {
    site,
    values: Schema.Tuple([value, value, value, value]),
    n: value,
    length: Schema.Literals([1, 2, 3, 4]),
    reverse: Schema.Boolean,
  },
  ({ site, values, n, length, reverse }) => {
    const items = values.slice(0, length);
    if (reverse) {
      items.reverse();
    }
    const sample = trial(site, items, n);
    expect(check(sample)).toEqual({
      closed: { ok: sample.answer },
      positive: { ok: [] },
      negative: { ok: [{ x: n }] },
    });
  },
  options
);

let report;
beforeAll(async () => {
  report = await live();
});
it.prop(
  "a later matching occurrence cannot win, and omitting earlier hits breaks this",
  { site, n: value, gap: Schema.Literals([1, 2, 3, 4]) },
  ({ site, n, gap }) => {
    const sample = trial(site, [n, n - gap, n], n);
    const later = site === "find" ? gap : site === "indexOf" ? 2 : 1;
    expect(check({ ...sample, answer: later })).toEqual({
      closed: { ok: 0 },
      positive: { ok: [{ x: n }] },
      negative: { ok: [] },
    });
    expect(report.coverage[site]).toBeGreaterThan(0);
    expect(report.witnesses[site].original).toEqual({ ok: [] });
    expect(report.witnesses[site].changed).toEqual({ ok: [{ x: 1 }] });
    expect(report.schedule).toBe(true);
  },
  options
);
