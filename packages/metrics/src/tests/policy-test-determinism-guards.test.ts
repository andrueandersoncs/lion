/**
 * Property-based tests for the `test-determinism-guards` modular policy
 * invariant (`invalid-prop-numruns` and `unbounded-test-sleep`).
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditTestDeterminismSource,
  collectTestDeterminismGuardsAtoms,
  MIN_STANDALONE_TEST_SLEEP_MS,
  testDeterminismGuardsExtension,
} from "../policy/test-determinism-guards.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const intRange = (min: number, max: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(min)).check(
      Schema.isLessThanOrEqualTo(max)
    )
  );
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{1,8}$/))
);

describe("test-determinism-guards modular policy invariant", () => {
  it.prop(
    "detects invalid @effect/vitest numRuns options and standalone >=25ms sleeps while allowing arbitrary.runs, polling loops, and short ticks",
    {
      badDelay: intRange(MIN_STANDALONE_TEST_SLEEP_MS, 500),
      runs: intRange(2, 40),
      shortDelay: intRange(0, MIN_STANDALONE_TEST_SLEEP_MS - 1),
      slug: slugArb,
    },
    ({ badDelay, runs, shortDelay, slug }) => {
      const file = `packages/agent/src/tests/${slug}.test.ts`;

      // 1. Invalid top-level numRuns & fastCheck.numRuns must be caught.
      const badTop = `it.effect.prop("x", { a: arb }, () => Effect.void, { numRuns: ${runs} });\n`;
      const topFindings = auditTestDeterminismSource(file, badTop);
      expect(topFindings.some((f) => f.kind === "invalid-prop-numruns")).toBe(
        true
      );

      const badNested = `it.prop("x", { a: arb }, () => {}, { fastCheck: { numRuns: ${runs} } });\n`;
      const nestedFindings = auditTestDeterminismSource(file, badNested);
      expect(
        nestedFindings.some((f) => f.kind === "invalid-prop-numruns")
      ).toBe(true);

      // 2. Valid `{ arbitrary: { runs } }` must pass cleanly.
      const goodProp = `it.effect.prop("x", { a: arb }, () => Effect.void, { arbitrary: { runs: ${runs} } });\n`;
      expect(auditTestDeterminismSource(file, goodProp)).toEqual([]);

      // 3. Standalone fixed sleep >= 25ms outside a loop must be caught.
      const badSleep = `const flush = () => new Promise<void>((r) => setTimeout(r, ${badDelay}));\n`;
      const sleepFindings = auditTestDeterminismSource(file, badSleep);
      expect(sleepFindings.some((f) => f.kind === "unbounded-test-sleep")).toBe(
        true
      );

      // 4. Polling loop sleep & <25ms micro-tick must pass cleanly.
      const goodLoop = `const wait = async () => { while (!ok) { await new Promise((r) => setTimeout(r, ${badDelay})); } };\n`;
      expect(auditTestDeterminismSource(file, goodLoop)).toEqual([]);

      const goodShort = `const tick = () => new Promise((r) => setTimeout(r, ${shortDelay}));\n`;
      expect(auditTestDeterminismSource(file, goodShort)).toEqual([]);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "Datalog rules flag invalid-prop-numruns and unbounded-test-sleep with kernel-verified why proofs and pass cleanly on the live repository",
    { slug: slugArb },
    ({ slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const file = `packages/agent/src/tests/${slug}.test.ts`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              [
                "invalid_prop_numruns",
                ["quote", file],
                ["quote", "line 10: invalid numRuns"],
              ],
              [
                "unbounded_test_sleep",
                ["quote", file],
                ["quote", "line 20: standalone setTimeout(40ms)"],
              ],
            ],
          })
        );
        const numRunsViolation = report.violations.find(
          (v) => v.kind === "invalid-prop-numruns" && v.subject === file
        );
        const sleepViolation = report.violations.find(
          (v) => v.kind === "unbounded-test-sleep" && v.subject === file
        );
        expect(numRunsViolation?.proofValid).toBe(true);
        expect(sleepViolation?.proofValid).toBe(true);

        expect(
          testDeterminismGuardsExtension.formatHint?.({
            detail: "line 10",
            kind: "invalid-prop-numruns",
            subject: file,
          })
        ).toContain("arbitrary: { runs: N }");

        const liveAtoms = collectTestDeterminismGuardsAtoms(REPOSITORY);
        expect(liveAtoms).toEqual([]);
      }),
    { arbitrary: { runs: 5 } }
  );
});
