import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  evaluatePlan,
  formatNotesSchemaError,
  formatSaysSchemaHint,
} from "../plan.ts";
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
                because: "test fixture records a decision",
                chose: "configured-behavior",
                decision: "plan-test-decision",
                over: ["default-behavior"],
              },
            },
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

  it.effect.prop(
    "validates plan claims and referenced probes against 01-frame.src.json (Says, Area, FeatureKind)",
    {
      claimArea: Arbitrary.schema(
        Schema.Literals(["record", "build", "ui", "bogus-area"])
      ),
      featureKind: Arbitrary.schema(
        Schema.Literals(["capability", "tool", "widget"])
      ),
      probeArea: Arbitrary.schema(
        Schema.Literals(["record", "packages", "ui"])
      ),
    },
    ({ claimArea, featureKind, probeArea }) =>
      Effect.gen(function* () {
        const prose = "The plan checks schemas early.";
        const notes: Notes = {
          claims: [
            {
              quote: prose,
              says: {
                area: "record",
                because: "test fixture records a decision",
                chose: "schema-check",
                decision: "schema-validation-decision",
                over: ["skip-schema-check"],
              },
            },
            {
              quote: prose,
              says: {
                area: claimArea,
                holds: true,
                predicts: [{ behavior: "schema-case", is: "ok" }],
                rule: "schema-rule",
                statement: "Schema rule statement",
              },
            },
            {
              quote: prose,
              says: {
                feature: "schema-feat",
                kind: featureKind,
                present: true,
              },
            },
          ],
          context: prose,
          decision: prose,
          title: "Schema validation test",
        };
        const probes: Probe[] = [
          {
            area: probeArea,
            case: "schema-case",
            program: ["quote", "ok"],
          },
          {
            feature: "schema-feat",
            kind: featureKind,
            program: true,
          },
        ];

        const report = yield* evaluatePlan(notes, probes);
        const validAreas = new Set(["record", "build", "packages"]);
        const validKinds = new Set(["capability", "tool"]);
        const expectedValid =
          validAreas.has(claimArea) &&
          validKinds.has(featureKind) &&
          validAreas.has(probeArea);

        expect(report.schemaErrors.length === 0).toBe(expectedValid);
        expect(report.complete).toBe(expectedValid);
        if (!validAreas.has(claimArea)) {
          expect(
            report.schemaErrors.some((e) => e.includes("expected shape:"))
          ).toBe(true);
        }
        if (!validKinds.has(featureKind)) {
          expect(
            report.schemaErrors.some((e) => e.includes("valid FeatureKind:"))
          ).toBe(true);
        }
        if (!validAreas.has(probeArea)) {
          expect(
            report.schemaErrors.some((e) => e.includes("valid Area:"))
          ).toBe(true);
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "formatSaysSchemaHint emits the matching minimal valid JSON shape for every Says claim kind",
    {
      kind: Arbitrary.schema(
        Schema.Literals(["rule", "behavior", "feature", "decision", "measured"])
      ),
    },
    ({ kind }) => {
      const hint = formatSaysSchemaHint({ [kind]: "example" });
      expect(hint).toContain("expected shape:");
      expect(hint).toContain(`"${kind}"`);
      if (kind === "rule") {
        expect(hint).toContain('"holds": true');
        expect(hint).toContain('"predicts"');
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "rejects plan notes with disallowed top-level fields against history/core.json Notes schema and names the unexpected key",
    {
      badKey: Arbitrary.schema(
        Schema.Literals(["date", "author", "status", "summary"])
      ),
    },
    ({ badKey }) =>
      Effect.gen(function* () {
        const prose = "The plan checks the outer Notes schema.";
        const baseNotes: Notes = {
          claims: [
            {
              quote: prose,
              says: {
                area: "record",
                because: "test fixture records a decision",
                chose: "check-notes-schema",
                decision: "outer-notes-decision",
                over: ["skip-notes-schema"],
              },
            },
            {
              quote: prose,
              says: {
                area: "record",
                behavior: "outer-notes-case",
                is: "ok",
              },
            },
          ],
          context: prose,
          decision: prose,
          title: "Outer Notes schema test",
        };
        const badNotes = {
          ...baseNotes,
          [badKey]: "2026-12-02",
        } as unknown as Notes;
        const probes: Probe[] = [
          {
            area: "record",
            case: "outer-notes-case",
            program: ["quote", "ok"],
          },
        ];

        const okReport = yield* evaluatePlan(baseNotes, probes);
        expect(okReport.schemaErrors).toEqual([]);
        expect(okReport.complete).toBe(true);

        const badReport = yield* evaluatePlan(badNotes, probes);
        expect(badReport.complete).toBe(false);
        expect(
          badReport.schemaErrors.some(
            (e) =>
              e.includes(`unexpected field(s): ${JSON.stringify(badKey)}`) &&
              e.includes("allowed Notes fields:")
          )
        ).toBe(true);
        expect(formatNotesSchemaError(badNotes)).toContain(
          JSON.stringify(badKey)
        );
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "evaluates history/core.json undecided_record and unknown_decision rules directly during evaluatePlan",
    {
      hasDecisionClaim: flagArb,
      hasTitle: flagArb,
      refKnown: flagArb,
      refTarget: Arbitrary.schema(
        Schema.Literals(["existing-rec", "other-rec", "missing-rec"])
      ),
    },
    ({ hasDecisionClaim, hasTitle, refKnown, refTarget }) =>
      Effect.gen(function* () {
        const prose = "The plan checks history/core.json record invariants.";
        const notes: Notes = {
          claims: [
            ...(hasDecisionClaim
              ? [
                  {
                    quote: prose,
                    says: {
                      area: "record",
                      because: "keeps record decided",
                      chose: "core-rules",
                      decision: "core-rules-check",
                      over: ["ad-hoc"],
                    },
                  },
                ]
              : []),
            {
              decisions: [refTarget],
              quote: prose,
              says: {
                area: "record",
                behavior: "core-invariant-case",
                is: "works",
              },
            },
          ],
          context: prose,
          decision: prose,
          ...(hasTitle ? { title: "Core rules invariant test" } : {}),
        };
        const probes: Probe[] = [
          {
            area: "record",
            case: "core-invariant-case",
            program: ["quote", "works"],
          },
        ];
        const knownRecordIds = new Set<string>(refKnown ? [refTarget] : []);
        const report = yield* evaluatePlan(notes, probes, undefined, {
          knownRecordIds,
          notePath: "history/notes/core-rules-demo.json",
        });

        const expectUndecided = hasTitle && !hasDecisionClaim;
        const expectUnknownDecision = !refKnown;
        expect(
          report.schemaErrors.some((e) => e.includes("undecided_record"))
        ).toBe(expectUndecided);
        expect(
          report.schemaErrors.some((e) => e.includes("unknown_decision"))
        ).toBe(expectUnknownDecision);
        expect(report.complete).toBe(
          !(expectUndecided || expectUnknownDecision)
        );
      }),
    { arbitrary: { runs: 24 } }
  );
});
