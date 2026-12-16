import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { first, partition } from "./first.mjs";
import { generate } from "./generate.mjs";
import { check, run } from "./partition.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid runs");
}
const options = { arbitrary: { runs } };
const mask = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 65_535 })
);
it.prop(
  "earliest match and final absence agree with per-world search across masks and pruning policies",
  {
    initial: mask,
    ambient: mask,
    masks: Schema.Array(mask),
  },
  ({ initial, ambient, masks }) => {
    for (const prune of [false, true]) {
      check(masks, initial, ambient, prune);
    }
  },
  options
);

it.prop(
  "an observation can fail before restricting or reading a later test",
  {
    initial: mask,
    p: mask,
    n: mask,
  },
  ({ initial, p, n }) => {
    const log = [];
    const failure = new Error(String(n));
    expect(() =>
      partition(
        {
          and: (x, y) => x & y,
          not: (x) => {
            log.push(x);
            return ~x;
          },
          restrict: (x) => x,
          emit: (x) => {
            log.push(x);
            throw failure;
          },
        },
        initial,
        p
      )
    ).toThrow(failure);
    expect(log).toEqual([initial & p]);
    const values = Array.from({ length: n % 8 }, () => false);
    const reads = [];
    first(
      {
        read: (x) => {
          reads.push(x);
          if (x === failure) {
            throw x;
          }
          return x;
        },
        and: (a, b) => a && b,
        not: (a) => !a,
        restrict: (x) => x,
        emit: () => {},
        done: (x) => !x,
        finish: () => {},
      },
      [...values, true, failure],
      true
    );
    expect(reads).toEqual([...values, true]);
    const bit = 1 << (n % 16);
    expect(run([bit, failure], bit | 65_536, bit, true).trace.length).toBe(1);
    expect(() => run([bit, failure], bit | 65_536, bit, false)).toThrow(
      failure
    );
  },
  options
);

it.prop(
  "a missing, additional or reused observation cannot accidentally consume the next plan",
  {
    index: mask,
  },
  ({ index }) => {
    const key = `q${index}`,
      source = `$first("${key}");`;
    const plans = { [key]: index };
    const emit = (id) => `read(${id});`;
    expect(generate(source, plans, emit)).toBe(emit(index));
    for (const damaged of [
      `${source}\n${source}`,
      "",
      source.replace(key, `${key}x`),
    ]) {
      expect(() => generate(damaged, plans, emit)).toThrow();
    }
  },
  options
);
