import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  evalLionSync,
  safeStdlib,
  verifyProof,
} from "../../../packages/core/src/index.ts";
import { example } from "./client.mjs";
import { live } from "./live.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
// Run all five isolated implementations just once, then vary the public
// inputs in the ordinary unmodified evaluator.
const report = live();
const seen = new Map();

it.prop(
  "only recursive refresh rejects every mixed tree after withdrawal",
  {
    n: int(-24, 24),
    shape: Schema.Literals(["nested", "mixed", "cases", "lemma"]),
  },
  ({ n, shape }) => {
    if (!seen.has(n)) {
      seen.set(n, evalLionSync(JSON.parse(JSON.stringify(example(n)))));
    }
    const { before, gone } = seen.get(n);
    expect(before).toMatchObject({
      fact: true,
      [shape]: true,
      other: true,
      wrong: false,
    });
    expect(gone).toMatchObject({
      fact: false,
      [shape]: false,
      other: true,
      wrong: false,
    });
    const { native, local, root } = report.contexts;
    expect(native).toEqual(["other"]);
    expect(local).toContain("fact");
    expect(root).not.toContain("fact");
    for (const mutant of [local, root]) {
      expect(mutant).toContain(shape);
    }
  },
  options
);

it.prop(
  "an earlier invalid child protects every enclosing checker from a later failed read",
  { depth: int(0, 6), first: Schema.Boolean, local: Schema.Boolean },
  ({ depth, first, local }) => {
    const trace = [];
    const fault = {
      get kind() {
        trace.push(1);
        throw new Error("late read");
      },
    };
    let input = [first ? { kind: "trivial", value: true } : {}, fault];
    for (let i = 0; i < depth; i++) {
      input = { proved: true, proof: input };
    }
    const check = () =>
      local
        ? verifyProof(input)
        : evalLionSync(["proof/valid?", ["supply"]], {
            environment: { ...safeStdlib, supply: () => input },
          });
    if (first) {
      expect(check).toThrow("late read");
    } else {
      expect(check()).toBe(false);
    }
    expect(trace).toEqual(first ? [1] : []);
  },
  options
);

it.prop(
  "a vacuous flag on any success wrapper invalidates the whole receipt in both modes",
  {
    inner: int(0, 5),
    outer: int(0, 5),
    mode: Schema.Literals(["local", "current"]),
  },
  ({ inner, outer, mode }) => {
    const check =
      mode === "local"
        ? verifyProof
        : (x) => evalLionSync(["proof/valid?", ["quote", x]]);
    function make(vacuous) {
      let w = { kind: "trivial", value: true };
      for (let i = 0; i <= inner + outer; i++) {
        w =
          i === inner
            ? { proved: true, proof: w, vacuous }
            : { proved: true, proof: w };
      }
      return w;
    }
    expect(check(make(false))).toBe(true);
    expect(check(make(true))).toBe(false);
    expect(report.shared.native[mode]).toBe(false);
    expect(report.shared.wrong[mode]).toBe(true);
    expect(report.routes[mode].damage.outerVacuous).toBe(26);
  },
  options
);
