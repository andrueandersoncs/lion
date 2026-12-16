import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { complete, loadProgram } from "./scripts.mjs";

const direct = loadProgram(false),
  compiled = loadProgram(true);
const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const batches = Schema.Array(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))
);
const events = Schema.Array(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))
);
const omit = loadProgram(true, "late");
const retained = loadProgram(true, "private");
const again = loadProgram(true, "second");
const wrong = loadProgram(true, "identity");
const stale = loadProgram(true, "reset");

it.prop(
  "truth and listing use identical requests even if a body fails or a retry fails",
  { a: events, b: events, xs: events },
  ({ a, b, xs }) => {
    const [list, truth] = [true, false].map((mode) => {
      const actual = compiled(a, b, xs, mode);
      expect(actual).toEqual(direct(a, b, xs, mode));
      expect(actual.observer).toBe(true);
      return actual.log;
    });
    expect(list.slice(0, -1)).toEqual(truth.slice(0, -1));
    const out = list.at(-1);
    expect(truth.at(-1)).toEqual(
      out[0] === 15 ? [15, Number(out.length > 1)] : out
    );
    expect(list.filter(([k]) => k === 14).length).toBeLessThanOrEqual(1);
  },
  options
);

it.prop(
  "failed work is observable but its rows are private to the abandoned attempt",
  { before: batches, after: batches },
  ({ before, after }) => {
    const xs = [2, ...before, 4, ...after, 0],
      args = [[9], [0], xs, true];
    const { log, observer } = compiled(...args);
    const i = log.findIndex(([n]) => n === 14);
    expect(observer).toBe(true);
    expect(i).toBe(before.length + 4);
    expect(log.slice(i, i + 3)).toEqual([[14], [11, 0], [12, 0, 9]]);
    expect(log.at(-1)).toEqual([
      15,
      ...after.flatMap((x) => (x === 1 ? [] : x === 2 ? [12] : [22, 22])),
    ]);
    expect(omit(...args).log).not.toEqual(log);
    expect(retained(...args).log.at(-1)).not.toEqual(log.at(-1));
    expect(stale(...args).observer).toBe(false);
  },
  options
);

it.prop(
  "the marker is caught by identity exactly once",
  { before: batches, after: batches },
  ({ before, after }) => {
    const args = [[0], [0], [...before, 4, ...after, 4], true];
    expect(compiled(...args).log.at(-1)).toEqual([16]);
    expect(again(...args).log.at(-1)).toEqual([15]);
    args[2] = [...before, 5];
    expect(compiled(...args).log.at(-1)).toEqual([17]);
    expect(wrong(...args).log.at(-1)).toEqual([15]);
  },
  options
);

it.prop(
  "a missing or duplicated script is never a successful comparison",
  { k: Schema.Int },
  ({ k }) => {
    const xs = [Math.abs(k) % 6, 4, 4, 4];
    const a = [[3], [2], xs],
      b = [[3], [1], xs];
    const keys = [a, b].map((x) => JSON.stringify(x));
    expect(() => complete(keys, [b, a])).not.toThrow();
    expect(() => complete(keys, [a])).toThrow(/missing script/);
    expect(() => complete(keys, [b, b])).toThrow(/repeated script/);
    expect(() => complete(keys, [a, [a[1], a[0], xs]])).toThrow(/unexpected/);
  },
  options
);
