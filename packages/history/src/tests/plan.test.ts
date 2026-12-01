import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { evaluatePlan } from "../plan.ts";
import type { Probe } from "../probes.ts";
import type { Notes } from "../record.ts";

const outcomeArb = Arbitrary.schema(
  Schema.Literals(["enabled", "disabled", "fast", "strict"])
);
const flagArb = Arbitrary.schema(Schema.Boolean);

describe("plan evaluation in Lion", () => {
  it.effect.prop(
    "derives plan_complete iff every expected behavior, feature, and active rule prediction matches its live probe",
    {
      actualBehavior: outcomeArb,
      actualFeature: flagArb,
      expectedBehavior: outcomeArb,
      expectedFeature: flagArb,
      includeFeatureProbe: flagArb,
      ruleHolds: flagArb,
    },
    ({
      actualBehavior,
      actualFeature,
      expectedBehavior,
      expectedFeature,
      includeFeatureProbe,
      ruleHolds,
    }) =>
      Effect.gen(function* () {
        const prose = "The pipeline uses the configured behavior and feature.";
        const notes: Notes = {
          claims: [
            {
              quote: prose,
              says: {
                area: "build",
                holds: ruleHolds,
                predicts: [
                  {
                    behavior: "plan-test-behavior",
                    is: expectedBehavior,
                  },
                ],
                rule: "plan-test-rule",
                statement: "Plan test rule",
              },
            },
            {
              quote: prose,
              says: {
                feature: "plan-test-feature",
                kind: "tool",
                present: expectedFeature,
              },
            },
          ],
          context: prose,
          decision: prose,
          title: "Plan test decision",
        };

        const probes: Probe[] = [
          {
            area: "build",
            case: "plan-test-behavior",
            program: ["quote", actualBehavior],
          },
          ...(includeFeatureProbe
            ? [
                {
                  feature: "plan-test-feature",
                  kind: "tool",
                  program: actualFeature,
                } satisfies Probe,
              ]
            : []),
        ];

        const report = yield* evaluatePlan(notes, probes);

        const behaviorOk = !ruleHolds || actualBehavior === expectedBehavior;
        const featureOk =
          includeFeatureProbe && actualFeature === expectedFeature;
        expect(report.complete).toBe(behaviorOk && featureOk);
        expect(report.quoteErrors).toEqual([]);

        if (!includeFeatureProbe) {
          expect(report.unprobed).toContainEqual({
            kind: "feature",
            subject: "plan-test-feature",
          });
        } else if (actualFeature !== expectedFeature) {
          expect(report.pending).toContainEqual({
            actual: String(actualFeature),
            expected: expectedFeature,
            kind: "feature",
            subject: "plan-test-feature",
          });
        }

        if (ruleHolds && actualBehavior !== expectedBehavior) {
          expect(report.pending).toContainEqual({
            actual: actualBehavior,
            expected: expectedBehavior,
            kind: "behavior",
            subject: "plan-test-behavior",
          });
        }
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "rejects plans whose claim quote is absent from the note prose",
    { expected: outcomeArb },
    ({ expected }) =>
      Effect.gen(function* () {
        const notes: Notes = {
          claims: [
            {
              quote: "unquoted sentence not in prose",
              says: {
                area: "build",
                behavior: "plan-quote-case",
                is: expected,
              },
            },
          ],
          context: "Actual prose text.",
          decision: "Actual decision text.",
          title: "Quote check test",
        };
        const probes: Probe[] = [
          {
            area: "build",
            case: "plan-quote-case",
            program: ["quote", expected],
          },
        ];
        const report = yield* evaluatePlan(notes, probes);
        expect(report.complete).toBe(false);
        expect(report.quoteErrors).toEqual(["unquoted sentence not in prose"]);
      }),
    { arbitrary: { runs: 10 } }
  );
});
