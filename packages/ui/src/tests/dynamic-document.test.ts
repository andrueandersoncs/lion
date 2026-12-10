import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  BUILTIN_PATTERN_SEARCHES,
  buildDynamicDocumentUi,
  compileEnrichedLionProgram,
  evaluateDynamicDocument,
  extractDynamicSuggestions,
  type SuggestionOverride,
} from "../dynamic-document.ts";
import {
  canCommitSuggestion,
  classifySuggestionAmbiguity,
  classifySuggestionTone,
  computeFormulaMetric,
  type EnrichmentStatus,
  enrichmentProgressPct,
  type FormulaOp,
  nextSuggestionStatus,
  spansOverlap,
} from "../dynamic-document-kernel.ts";
import { verifyUiTree } from "../verify.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(intBetween(0, items.length - 1), (index) => items[index] as A);

const statusArb = pick<EnrichmentStatus>([
  "suggested",
  "accepted",
  "edited",
  "rejected",
]);

const actionArb = pick(["accept", "edit", "reject", "reset", "noop"] as const);

const formulaOpArb = pick<FormulaOp>([
  "sum",
  "count",
  "avg",
  "min",
  "max",
  "ratio",
]);

describe("gradual enrichment dynamic documents (@lionlang/ui)", () => {
  it.prop(
    "spansOverlap is symmetric, irreflexive on empty intervals, and exact on half-open spans",
    {
      a: intBetween(-20, 40),
      b: intBetween(-20, 40),
      c: intBetween(-20, 40),
      d: intBetween(-20, 40),
    },
    ({ a, b, c, d }) => {
      const ab = spansOverlap(a, b, c, d);
      const ba = spansOverlap(c, d, a, b);
      expect(ab).toBe(ba);
      if (a >= b || c >= d) {
        expect(ab).toBe(false);
      } else {
        expect(ab).toBe(a < d && c < b);
      }
      expect(spansOverlap(a, a, c, d)).toBe(false);
    }
  );

  it.prop(
    "ambiguity gate and suggestion transitions never allow unreviewed or unedited ambiguous facts to commit",
    {
      action: actionArb,
      dupes: intBetween(0, 4),
      overlaps: intBetween(0, 4),
      status: statusArb,
      warnings: intBetween(0, 4),
    },
    ({ action, dupes, overlaps, status, warnings }) => {
      const isAmbiguous = classifySuggestionAmbiguity(
        overlaps,
        dupes,
        warnings
      );
      expect(isAmbiguous).toBe(overlaps > 0 || dupes > 0 || warnings > 0);

      expect(canCommitSuggestion("suggested", isAmbiguous)).toBe(false);
      expect(canCommitSuggestion("rejected", isAmbiguous)).toBe(false);
      expect(canCommitSuggestion("accepted", true)).toBe(false);
      expect(canCommitSuggestion("accepted", false)).toBe(true);
      expect(canCommitSuggestion("edited", isAmbiguous)).toBe(true);

      const next = nextSuggestionStatus(status, action, isAmbiguous);
      if (status === "suggested" && action === "accept" && isAmbiguous) {
        expect(next).toBe("suggested");
        expect(canCommitSuggestion(next, isAmbiguous)).toBe(false);
      }
      if (action === "edit") {
        expect(next).toBe("edited");
        expect(canCommitSuggestion(next, isAmbiguous)).toBe(true);
      }
      if (action === "reject") {
        expect(next).toBe("rejected");
        expect(canCommitSuggestion(next, isAmbiguous)).toBe(false);
      }

      const tone = classifySuggestionTone(status, isAmbiguous);
      if (canCommitSuggestion(status, isAmbiguous)) {
        expect(tone).toBe("ok");
      } else if (status === "rejected") {
        expect(tone).toBe("muted");
      } else if (isAmbiguous) {
        expect(tone).toBe("warn");
      } else {
        expect(tone).toBe("accent");
      }
    }
  );

  it.prop(
    "enrichmentProgressPct stays clamped in [0, 100] and computeFormulaMetric guards zero counts and denominators",
    {
      committed: intBetween(-10, 80),
      count: intBetween(0, 20),
      denom: intBetween(0, 20),
      maxVal: intBetween(0, 100),
      minVal: intBetween(-50, 50),
      op: formulaOpArb,
      rejected: intBetween(-2, 15),
      sum: intBetween(-100, 500),
      total: intBetween(-5, 60),
    },
    ({ committed, count, denom, maxVal, minVal, op, rejected, sum, total }) => {
      const pct = enrichmentProgressPct(committed, total, rejected);
      expect(pct).toBeGreaterThanOrEqual(0);
      expect(pct).toBeLessThanOrEqual(100);
      const activeTotal = total - Math.max(0, rejected);
      if (total <= 0 || committed <= 0) {
        expect(pct).toBe(0);
      } else if (activeTotal <= 0 || committed >= activeTotal) {
        expect(pct).toBe(100);
      }

      const metric = computeFormulaMetric(
        op,
        sum,
        count,
        minVal,
        maxVal,
        denom
      );
      expect(Number.isFinite(metric)).toBe(true);
      if (op === "avg" && count === 0) {
        expect(metric).toBe(0);
      }
      if (op === "ratio" && denom === 0) {
        expect(metric).toBe(0);
      }
    }
  );

  it.effect.prop(
    "freeform notes extract editable suggestions, gate duplicate keys, compile exact runnable Lion JSON, and pass verifyUiTree",
    {
      addDuplicate: Arbitrary.schema(Schema.Boolean),
      commitMode: pick(["none", "safe-only", "resolve-all"] as const),
      formulaMode: pick(["preview-all", "committed-only"] as const),
      v1: intBetween(5, 95),
      v2: intBetween(10, 120),
    },
    ({ addDuplicate, commitMode, formulaMode, v1, v2 }) =>
      Effect.gen(function* () {
        const lines = [
          `latency_a: ${v1} ms`,
          `latency_b: ${v2} ms`,
          ...(addDuplicate ? [`latency_a: ${v1 + 7} ms`] : []),
          "- [x] Ship dynamic doc kernel @alice",
          "- [ ] Verify live probes @bob",
          "2026-12-06: Release gradual enrichment",
        ];
        const text = lines.join("\n");

        const initial = extractDynamicSuggestions(
          text,
          BUILTIN_PATTERN_SEARCHES
        );
        expect(initial.length).toBeGreaterThanOrEqual(5);

        const dupHits = initial.filter(
          (s) => s.relation === "metric" && s.fields.name === "latency_a"
        );
        if (addDuplicate) {
          expect(dupHits.length).toBe(2);
          for (const hit of dupHits) {
            expect(hit.ambiguous).toBe(true);
            expect(hit.ambiguityReason).toContain("duplicate metric key");
          }
        } else {
          expect(dupHits.length).toBe(1);
          expect(dupHits[0]?.ambiguous).toBe(false);
        }

        const overrides: Record<string, SuggestionOverride> = {};
        for (const s of initial) {
          if (commitMode === "safe-only" && !s.ambiguous) {
            overrides[s.id] = { fields: s.fields, status: "accepted" };
          } else if (commitMode === "resolve-all") {
            overrides[s.id] = {
              fields: s.fields,
              status: s.ambiguous ? "edited" : "accepted",
            };
          }
        }

        const snapshot = evaluateDynamicDocument({
          formulaMode,
          overrides,
          text,
          title: "Property Test Notes",
        });

        if (commitMode === "none") {
          expect(snapshot.committedCount).toBe(0);
          expect(snapshot.progressPct).toBe(0);
          expect(compileEnrichedLionProgram(snapshot.suggestions)).toEqual([
            "begin",
            ["quote", []],
          ]);
        } else if (commitMode === "safe-only") {
          for (const c of snapshot.committedSuggestions) {
            expect(c.ambiguous).toBe(false);
          }
          expect(snapshot.ambiguousCount).toBe(addDuplicate ? 2 : 0);
        } else {
          expect(snapshot.committedCount).toBe(snapshot.suggestions.length);
          expect(snapshot.progressPct).toBe(100);
          expect(snapshot.ambiguousCount).toBe(0);
        }

        const evalResult = yield* run(snapshot.lionProgram, stdlib);
        expect(Array.isArray(evalResult)).toBe(true);
        if (commitMode === "none") {
          expect(evalResult).toEqual([]);
        } else {
          expect((evalResult as readonly unknown[]).length).toBeGreaterThan(0);
        }

        const tree = buildDynamicDocumentUi(snapshot, {
          editingId: initial[0]?.id,
          showControls: true,
        });
        const report = yield* verifyUiTree(tree, {
          viewId: `dyndoc-${commitMode}-${formulaMode}`,
        });
        expect(report.violations).toEqual([]);
        expect(report.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 18 } }
  );

  it.effect.prop(
    "live dynamic-document enrichment traces conform to non-leakage and monotonic commitment under proof/trace and proof/valid?",
    { v1: intBetween(1, 80), v2: intBetween(1, 80) },
    ({ v1, v2 }) =>
      Effect.gen(function* () {
        const text = [
          `latency_a: ${v1} ms`,
          `latency_b: ${v2} ms`,
          "- [x] Ship verified kernel @alice",
        ].join("\n");
        const extracted = extractDynamicSuggestions(
          text,
          BUILTIN_PATTERN_SEARCHES
        );
        const s0Eval = evaluateDynamicDocument({
          formulaMode: "committed-only",
          overrides: {},
          text,
          title: "Trace",
        });
        const partialOverrides: Record<string, SuggestionOverride> = {};
        if (extracted[0] !== undefined) {
          partialOverrides[extracted[0].id] = {
            fields: extracted[0].fields,
            status: "accepted",
          };
        }
        const s1Eval = evaluateDynamicDocument({
          formulaMode: "committed-only",
          overrides: partialOverrides,
          text,
          title: "Trace",
        });
        const allOverrides: Record<string, SuggestionOverride> = {};
        for (const s of extracted) {
          allOverrides[s.id] = { fields: s.fields, status: "accepted" };
        }
        const s2Eval = evaluateDynamicDocument({
          formulaMode: "committed-only",
          overrides: allOverrides,
          text,
          title: "Trace",
        });

        const trace = [s0Eval, s1Eval, s2Eval].map((ev) => ({
          committed: ev.committedCount,
          total: ev.suggestions.length,
          unreviewedLeaked:
            ev.committedCount >
            ev.suggestions.filter(
              (s) => s.status === "accepted" || s.status === "edited"
            ).length
              ? 1
              : 0,
        }));

        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "tr",
              [
                "proof/prove",
                {
                  init: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "committed"], 0],
                      ["=", ["object/get", "s", "unreviewedLeaked"], 0],
                      ["number/greaterThan", ["object/get", "s", "total"], 0],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "unreviewedLeaked"], 0],
                      [
                        "number/lessThanOrEqualTo",
                        ["object/get", "s", "committed"],
                        ["object/get", "s", "total"],
                      ],
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "and",
                      [
                        "number/greaterThan",
                        ["object/get", "s2", "committed"],
                        ["object/get", "s", "committed"],
                      ],
                      ["=", ["object/get", "s2", "unreviewedLeaked"], 0],
                    ],
                  ],
                  trace: ["quote", trace],
                },
              ],
            ],
            {
              proved: ["object/get", "tr", "proved"],
              steps: ["object/get", "tr", "steps"],
              valid: ["proof/valid?", "tr"],
            },
          ],
          stdlib
        )) as { proved: boolean; steps: number; valid: boolean };
        expect(res).toEqual({ proved: true, steps: 2, valid: true });
      }),
    { arbitrary: { runs: 12 } }
  );
});
