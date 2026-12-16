import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { checks, compare } from "./checks.mjs";
import { premise } from "./premise.mjs";
import { project } from "./project.mjs";
import { first, guarded, reduction, want } from "./search.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const opts = { arbitrary: { runs } };
const mask = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }));
const row = Schema.Tuple([mask, mask, mask]);
const request = Schema.Literals(["matched", "exhausted"]);

beforeAll(() => {
  const results = checks();
  expect(results.cases).toBe(15_625);
  expect(results.sameCost).toBe(false);
  expect(results.ordered.absence).toEqual(results.union.absence);
  expect(results.totals.stops).toBeGreaterThan(0);
});

it.prop(
  "each active assignment has a unique stop after the same visible probes as a scalar search",
  {
    active: mask,
    count: mask,
    rows: Schema.Tuple(Array.from({ length: 15 }, () => row)),
  },
  ({ active, count, rows }) => {
    for (const inputs of [
      rows.slice(0, count),
      rows.slice(0, count).map(([v, m]) => [v, m, 0]),
    ]) {
      const result = compare(active, inputs);
      const reached = active.toString(2).split("1").length - 1;
      expect(result.stops + result.found + result.empty).toBe(reached);
      if (inputs.every((x) => x[2] === 0)) {
        expect(result.stops).toBe(0);
      }
    }
  },
  opts
);

it.prop(
  "a match with no payload is still a committed witness and its flag is read once",
  { request, firstAt: mask },
  ({ request, firstAt }) => {
    const trace = [];
    const probes = Array.from({ length: firstAt + 2 }, (_, i) => () => {
      if (i > firstAt) {
        throw new Error("extra read");
      }
      return {
        get matched() {
          trace.push(i);
          return i === firstAt && trace.length === i + 1;
        },
        get answer() {
          if (i !== firstAt) {
            throw new Error("invisible payload");
          }
          return undefined;
        },
      };
    });
    const result = first(probes);
    expect(result).toEqual({ matched: true, answer: undefined });
    expect(trace).toEqual(Array.from({ length: firstAt + 1 }, (_, i) => i));
    expect(want(request, result)).toBe(request === "matched");
    expect(want(request, first([]))).toBe(request === "exhausted");
    expect(() => first([() => ({ matched: 0 })])).toThrow(TypeError);
    expect(() => want(request, {})).toThrow(TypeError);
  },
  opts
);

it.prop(
  "a malformed question or surrounding operator cannot reinterpret a signed count",
  {
    request,
    outer: Schema.Literals([
      "!$seek.count(n)",
      "$seek.count(n).x",
      "$seek.truth(x)()",
      "$seek.dependency(tick())",
      "$seek.family(read(), xs, p=>p)",
      "$seek.family(d, xs, p=>get(answer,p))",
      "$seek.truth(x) ** 2",
      "x + $seek.count(n)",
      "$seek.deny(t,g,v)",
      "$seek.truth(x,y)",
      "$seek.count(y && z)",
      "$seek.never(x)",
      "$seek.family(x)",
      "$seek.dependency(a,b)",
    ]),
    broken: Schema.Literals([
      "",
      "undefined",
      "0",
      "constructor",
      "present",
      "first",
      "__proto__",
    ]),
  },
  ({ request, outer, broken }) => {
    expect(() => project(outer, request)).toThrow(SyntaxError);
    expect(() => project("$seek.truth(x)", broken)).toThrow(TypeError);
    expect(() => premise(broken, ["claim"])).toThrow(TypeError);
    expect(() => premise(request, [])).toThrow(TypeError);
    const expr = project("n=>!($seek.count(n))", request);
    expect(expr).toBe(
      request === "matched" ? "n=>!(n !== 0)" : "n=>!(n === 0)"
    );
  },
  opts
);

it.prop(
  "the only fold must handle the empty search and every reachable extension",
  {
    seen: Schema.Boolean,
    hit: Schema.Boolean,
  },
  ({ seen, hit }) => {
    expect(reduction()).toEqual({ seed: 0, op: "or" });
    const wrong = (ops, rest, rows) => {
      const result = guarded(ops, rest, rows);
      if (rows.length && rest !== seen && rows[0].match === hit) {
        return { ...result, rest: !result.rest };
      }
      return result;
    };
    expect(() => reduction(wrong)).toThrow(TypeError);
  },
  opts
);
