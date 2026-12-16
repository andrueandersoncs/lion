import { resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { beforeAll } from "vitest";
import {
  Pending,
  runAll,
} from "../../../packages/core/src/evaluation/compiled.ts";
import { exercise, paths } from "./paths.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}

beforeAll(async () => {
  const observations = await paths(resolve("packages/core"));
  expect(observations).toMatchObject({
    byMode: { args: 156, begin: 156, spliced: 156, cond: 1740 },
    statuses: {
      success: 520,
      throw: 486,
      failure: 486,
      interrupt: 486,
      invalid: 230,
    },
    delays: 4,
    limits: 20,
    scripts: 2208,
    resumptions: 3544,
    digest: "391a698d83af34252a893a15a9a4cb5650e1ffe8a63fcf9f69c5816488a285b7",
  });
  expect(observations.large).toHaveLength(8);
}, 60_000);

const depth = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }));
const word = Schema.Array(Schema.Boolean).check(Schema.isMaxLength(32));
const encode = (bits) => bits.map((v) => (v ? "v" : "t")).join("");
const options = { arbitrary: { runs }, timeout: 120_000 };

it.prop(
  "after a delayed reply, only the remaining suffix may start at zero",
  {
    depth,
    head: word,
    tail: word,
    stop: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
  },
  ({ depth, head, tail, stop }) => {
    const script = encode(head) + "tvx!#"[stop] + encode(tail);
    const result = exercise({ Pending, runAll }, "args", script, "t", depth);
    expect(result.status).toBe(
      ["success", "success", "throw", "failure", "interrupt"][stop]
    );
  },
  options
);

it.prop(
  "the same successful output cannot excuse an incorrect trace, depth, or accumulated prefix",
  { depth, tail: word },
  ({ depth, tail }) => {
    const script = `tvt${encode(tail)}`;
    const test = (fn) =>
      exercise({ Pending, runAll: fn }, "args", script, "t", depth);
    test(runAll);
    expect(() =>
      test((nodes, env, d) =>
        runAll(
          nodes.map((node) => (e) => node(e, d)),
          env,
          d
        )
      )
    ).toThrow();
    expect(() =>
      test((nodes, env, d) => {
        const result = runAll(nodes, env, d);
        return new Pending(
          Effect.suspend(() => {
            nodes[0](env, d);
            return result.effect;
          })
        );
      })
    ).toThrow();
    expect(() =>
      test((nodes, env, d) => {
        const retained = [];
        return new Pending(
          Effect.map(runAll(nodes, env, d).effect, (values) => {
            retained.push(...values);
            return retained;
          })
        );
      })
    ).toThrow();
  },
  options
);
