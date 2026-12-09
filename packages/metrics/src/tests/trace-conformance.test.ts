/**
 * Property-based tests for closed-loop runtime trace conformance projection
 * and negative bug-model trace rejection (`packages/metrics/src/trace-conformance.ts`).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  projectRuntimeTrace,
  type TraceConformanceModel,
  verifyBugModelRejectsTrace,
  verifyRuntimeTraceConformance,
} from "../trace-conformance.ts";

const counterEventArb = Arbitrary.schema(
  Schema.Literals(["inc", "stutter", "reset"])
);

const counterModel: TraceConformanceModel = {
  actionProperty: [
    "lambda",
    ["s", "s2"],
    ["number/greaterThanOrEqualTo", ["object/get", "s2", "count"], 0],
  ],
  actions: {
    inc: [
      "lambda",
      ["s", "s2"],
      [
        "=",
        ["object/get", "s2", "count"],
        ["number/add", ["object/get", "s", "count"], 1],
      ],
    ],
    reset: ["lambda", ["s", "s2"], ["=", ["object/get", "s2", "count"], 0]],
  },
  init: ["lambda", ["s"], ["=", ["object/get", "s", "count"], 0]],
  invariant: [
    "lambda",
    ["s"],
    ["number/greaterThanOrEqualTo", ["object/get", "s", "count"], 0],
  ],
  stuttering: true,
};

describe("closed-loop runtime trace conformance harness", () => {
  it.effect.prop(
    "certifies conforming projected traces with proof/trace + proof/valid? and rejects injected bug-model mutations",
    {
      events: Arbitrary.array(counterEventArb, { maxLength: 14, minLength: 1 }),
    },
    ({ events }) =>
      Effect.gen(function* () {
        const trace = projectRuntimeTrace({ count: 0 }, events, (prev, ev) => {
          if (ev === "inc") {
            return { action: "inc", state: { count: prev.count + 1 } };
          }
          if (ev === "reset") {
            return { action: "reset", state: { count: 0 } };
          }
          return { state: { count: prev.count } };
        });

        expect(trace.length).toBe(events.length + 1);

        const okReport = yield* verifyRuntimeTraceConformance(
          "counter-protocol",
          counterModel,
          trace
        );
        expect(okReport.proved).toBe(true);
        expect(okReport.valid).toBe(true);
        expect(okReport.certificateValid).toBe(true);
        expect(okReport.steps).toBe(events.length);

        // Mutated bug-model trace: illegal negative decrement bypassing transition guards.
        const buggyTrace = [...trace, { action: "inc", state: { count: -1 } }];
        const rejected = yield* verifyBugModelRejectsTrace(
          "counter-protocol-bug",
          counterModel,
          buggyTrace
        );
        expect(rejected).toBe(true);

        const bugReport = yield* verifyRuntimeTraceConformance(
          "counter-protocol-bug",
          counterModel,
          buggyTrace
        );
        expect(bugReport.proved).toBe(false);
        expect(bugReport.failedAt).toBe(trace.length);
        expect(bugReport.reason).toBe("step");
      }),
    { arbitrary: { runs: 20 } }
  );
});
