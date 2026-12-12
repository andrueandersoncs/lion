import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { extractHoles } from "@/analysis/lint";
import { run } from "@/evaluation/evaluate";
import {
  classifyExplicitHoleKind,
  computeCompletionPct,
  inferReturnTypeForOperator,
  shouldBlockProofWithHoles,
} from "@/evaluation/hole-kernel";
import {
  fillHoleAtPointer,
  hasActiveHoles,
  isExplicitHoleExpr,
  isTypedHoleValue,
  runIncomplete,
} from "@/evaluation/incomplete";
import { stdlib } from "@/modules";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);

const holeName = Arbitrary.schema(
  Schema.Literals(["discount", "pending_1", "conflict_2", "rate", "bonus"])
);

describe("@lionlang/core typed-hole live incomplete evaluation", () => {
  it.effect.prop(
    "evaluates complete bindings around canonical func/hole while strict run() still fails closed",
    { a: smallInt, b: smallInt, hName: holeName },
    ({ a, b, hName }) =>
      Effect.gen(function* () {
        const prog = [
          "begin",
          ["define", "x", a],
          ["define", "y", b],
          ["define", "sum", ["number/add", "x", "y"]],
          ["define", "missing", ["func/hole", hName, "number"]],
          ["define", "total", ["number/add", "sum", "missing"]],
          { missing: "missing", sum: "sum", total: "total" },
        ];
        const report = yield* runIncomplete(prog, stdlib);
        const partial = report.partialResult as Record<string, unknown>;
        expect(partial.sum).toBe(a + b);
        expect(isTypedHoleValue(partial.missing)).toBe(true);
        expect(isTypedHoleValue(partial.total)).toBe(true);
        expect(report.complete).toBe(false);
        expect(hasActiveHoles(report)).toBe(true);
        expect(
          report.holes.some((h) => h.kind === classifyExplicitHoleKind(hName))
        ).toBe(true);
        expect(report.liveBindings.sum).toBe(String(a + b));
        expect(extractHoles(prog).length).toBe(1);

        const strictAttempt = yield* Effect.match(run(prog, stdlib), {
          onFailure: () => "failed",
          onSuccess: () => "ok",
        });
        expect(strictAttempt).toBe("failed");
      })
  );

  it.effect.prop(
    "recognizes strictly canonical func/hole and never hijacks ordinary ?, ??, hole, or $hole data",
    { hName: holeName, qVal: smallInt },
    ({ hName, qVal }) =>
      Effect.gen(function* () {
        expect(isExplicitHoleExpr(["func/hole", hName, "number"])).toBe(true);
        for (const nonCanonical of [
          "?",
          "??",
          ["?", hName],
          ["??", hName],
          ["hole", hName, "number"],
          { $hole: hName, $type: "number" },
        ]) {
          expect(isExplicitHoleExpr(nonCanonical)).toBe(false);
          expect(extractHoles(nonCanonical)).toEqual([]);
        }
        // Ordinary strings like "?" and "??" and plain objects like { $hole: ... } evaluate identically in strict run() and runIncomplete()
        const urlProg = [
          "begin",
          [
            "define",
            "url",
            ["string/concat", "https://lion.dev", "?", `id=${qVal}`],
          ],
          ["define", "tag", "??"],
          ["define", "rec", { $hole: hName, $type: "number" }],
          { rec: "rec", tag: "tag", url: "url" },
        ];
        const strictOut = yield* run(urlProg, stdlib);
        const incReport = yield* runIncomplete(urlProg, stdlib);
        expect(incReport.complete).toBe(true);
        expect(incReport.holes).toEqual([]);
        expect(incReport.partialResult).toEqual(strictOut);
        expect((incReport.partialResult as Record<string, unknown>).url).toBe(
          `https://lion.dev?id=${qVal}`
        );
      })
  );

  it.effect.prop(
    "captures true live lexical scope when func/hole executes inside a lambda body",
    { arg: smallInt },
    ({ arg }) =>
      Effect.gen(function* () {
        const prog = [
          "begin",
          [
            "define",
            "compute",
            [
              "lambda",
              ["input_val"],
              [
                "begin",
                ["define", "doubled", ["number/multiply", "input_val", 2]],
                ["func/hole", "lambda_gap", "number"],
              ],
            ],
          ],
          ["compute", arg],
        ];
        const report = yield* runIncomplete(prog, stdlib);
        expect(isTypedHoleValue(report.partialResult)).toBe(true);
        const hole = report.holes.find((h) => h.label === "lambda_gap");
        expect(hole).toBeDefined();
        expect(hole?.scopeBindings.input_val).toBe(String(arg));
        expect(hole?.scopeBindings.doubled).toBe(String(arg * 2));
      })
  );

  it.effect.prop(
    "propagates holes through cond and comparison predicates without silently dropping branches",
    { a: smallInt },
    ({ a }) =>
      Effect.gen(function* () {
        const prog = [
          "cond",
          [
            ["number/greaterThan", a, ["func/hole", "threshold", "number"]],
            "high",
          ],
          ["else", "low"],
        ];
        const report = yield* runIncomplete(prog, stdlib);
        expect(isTypedHoleValue(report.partialResult)).toBe(true);
        expect(inferReturnTypeForOperator("number/greaterThan")).toBe(
          "boolean"
        );
        const predHole = report.holes.find(
          (h) => h.label === "number/greaterThan"
        );
        expect(predHole?.expectedType).toBe("boolean");
      })
  );

  it.effect.prop(
    "isolates individual hole-bearing fact atoms, keeps sibling facts queryable, and fails closed on proof/*",
    { v1: smallInt, v2: smallInt },
    ({ v1, v2 }) =>
      Effect.gen(function* () {
        const prog = [
          "begin",
          ["relation", "metric", ["name", "val"]],
          [
            "fact",
            ["metric", "ok", v1],
            ["metric", "gap", ["func/hole", "m_val", "number"]],
          ],
          ["define", "rows", ["find", "?v", ["metric", "ok", "?v"]]],
          [
            "define",
            "cert",
            ["proof/prove", ["=", ["func/hole", "p", "number"], v2]],
          ],
          { cert: "cert", rows: "rows" },
        ];
        const report = yield* runIncomplete(prog, stdlib);
        const out = report.partialResult as Record<string, unknown>;
        expect(out.rows).toEqual([v1]);
        expect(report.blockedRelations).toContain("metric");
        const cert = out.cert as Record<string, unknown>;
        expect(cert.proved).toBe(false);
        expect(cert.verdict).toBe("incomplete");
        expect(shouldBlockProofWithHoles(report.holes.length)).toBe(true);
      })
  );

  it.effect.prop(
    "fillHoleAtPointer turns an incomplete program into a complete one matching strict run()",
    { base: smallInt, fillVal: smallInt },
    ({ base, fillVal }) =>
      Effect.gen(function* () {
        const incompleteSource = JSON.stringify([
          "number/add",
          base,
          ["func/hole", "rhs", "number"],
        ]);
        const filled = fillHoleAtPointer(
          incompleteSource,
          "/2",
          String(fillVal)
        );
        expect(filled).not.toBeNull();
        const parsed = JSON.parse(filled as string);
        const strictVal = yield* run(parsed, stdlib);
        const incReport = yield* runIncomplete(parsed, stdlib);
        expect(incReport.complete).toBe(true);
        expect(incReport.completionPct).toBe(100);
        expect(incReport.partialResult).toBe(strictVal);
        expect(strictVal).toBe(base + fillVal);
      })
  );

  it.prop(
    "computeCompletionPct stays bounded in [0, 100]",
    {
      c: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 50 }))
      ),
      h: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 50 }))
      ),
    },
    ({ c, h }) => {
      const pct = computeCompletionPct(c, h);
      expect(pct).toBeGreaterThanOrEqual(0);
      expect(pct).toBeLessThanOrEqual(100);
      if (h === 0) {
        expect(pct).toBe(100);
      }
    }
  );

  it.effect.prop(
    "live incomplete-evaluation hole-filling traces conform to monotonic progress spec under proof/trace and proof/valid?",
    { a: smallInt, b: smallInt, fill1: smallInt, fill2: smallInt },
    ({ a, b, fill1, fill2 }) =>
      Effect.gen(function* () {
        const prog0 = [
          "begin",
          ["define", "x", a],
          ["define", "y", b],
          ["define", "h1", ["func/hole", "step_1", "number"]],
          ["define", "h2", ["func/hole", "step_2", "number"]],
          ["number/add", "x", "y", "h1", "h2"],
        ];
        const r0 = yield* runIncomplete(prog0, stdlib);
        const s1 = fillHoleAtPointer(
          JSON.stringify(prog0),
          "/3/2",
          String(fill1)
        ) as string;
        const p1 = JSON.parse(s1);
        const r1 = yield* runIncomplete(p1, stdlib);
        const s2 = fillHoleAtPointer(s1, "/4/2", String(fill2)) as string;
        const p2 = JSON.parse(s2);
        const r2 = yield* runIncomplete(p2, stdlib);

        const trace = [
          {
            complete: r0.complete ? 1 : 0,
            holes: r0.holes.length,
            pct: computeCompletionPct(
              Object.keys(r0.liveBindings).length,
              r0.holes.length
            ),
          },
          {
            complete: r1.complete ? 1 : 0,
            holes: r1.holes.length,
            pct: computeCompletionPct(
              Object.keys(r1.liveBindings).length,
              r1.holes.length
            ),
          },
          {
            complete: r2.complete ? 1 : 0,
            holes: r2.holes.length,
            pct: computeCompletionPct(
              Object.keys(r2.liveBindings).length,
              r2.holes.length
            ),
          },
        ];
        const strictFinal = yield* run(p2, stdlib);
        expect(strictFinal).toBe(a + b + fill1 + fill2);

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
                      ["number/greaterThan", ["object/get", "s", "holes"], 0],
                      ["=", ["object/get", "s", "complete"], 0],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s", "holes"],
                        0,
                      ],
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s", "pct"],
                        0,
                      ],
                      [
                        "number/lessThanOrEqualTo",
                        ["object/get", "s", "pct"],
                        100,
                      ],
                      [
                        "or",
                        ["=", ["object/get", "s", "complete"], 0],
                        ["=", ["object/get", "s", "holes"], 0],
                      ],
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "and",
                      [
                        "number/lessThan",
                        ["object/get", "s2", "holes"],
                        ["object/get", "s", "holes"],
                      ],
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s2", "pct"],
                        ["object/get", "s", "pct"],
                      ],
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
    { arbitrary: { runs: 15 } }
  );
});
