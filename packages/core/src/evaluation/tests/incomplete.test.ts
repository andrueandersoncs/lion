import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { extractHoles } from "@/analysis/lint";
import { run } from "@/evaluation/evaluate";
import {
  classifyExplicitHoleKind,
  computeCompletionPct,
  inferReturnTypeForOperator,
  shouldBlockProofWithHoles,
  shouldIsolateBlockedLogicForm,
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

  it.prop(
    "verified CALM kernel shouldIsolateBlockedLogicForm keeps monotonic joins live and isolates non-monotonic and certification forms",
    {
      hasNonMono: Schema.Boolean,
      head: Arbitrary.schema(
        Schema.Literals([
          "rule",
          "query",
          "find",
          "invariant",
          "why",
          "proof/prove",
          "proof/bounds",
          "fact",
        ])
      ),
      touchesBlocked: Schema.Boolean,
    },
    ({ hasNonMono, head, touchesBlocked }) => {
      const iso = shouldIsolateBlockedLogicForm(
        head,
        hasNonMono,
        touchesBlocked
      );
      if (!touchesBlocked) {
        expect(iso).toBe(false);
        return;
      }
      if (head === "invariant" || head === "why" || head.startsWith("proof/")) {
        expect(iso).toBe(true);
        return;
      }
      if (head === "rule" || head === "query" || head === "find") {
        expect(iso).toBe(hasNonMono);
        return;
      }
      expect(iso).toBe(false);
    }
  );

  it.effect.prop(
    "infers expected types for untyped holes inside Datalog forms from canonical Lion schemas (value/*?, schema/optional, schema/anyOf, schema/allOf, schema/arrayOf, named schema refs), logic var equalities, and operators",
    {
      base: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
      ),
    },
    ({ base }) =>
      Effect.gen(function* () {
        const prog = [
          "begin",
          [
            "schema",
            "PosInt",
            [
              "schema/allOf",
              "value/integer?",
              ["lambda", ["k"], ["number/greaterThan", "k", 0]],
            ],
            "Svc",
            {
              active: "value/boolean?",
              ms: ["schema/anyOf", "PosInt", null],
              name: ["schema/optional", "value/string?"],
              tags: ["schema/arrayOf", "value/string?"],
            },
          ],
          [
            "relation",
            "svc",
            ["name", "ms", "active", "tags"],
            { schema: "Svc" },
          ],
          [
            "fact",
            ["svc", "api", base, true, ["quote", ["prod"]]],
            [
              "svc",
              ["func/hole", "h_name"],
              ["func/hole", "h_ms"],
              ["func/hole", "h_active"],
              ["func/hole", "h_tags"],
            ],
          ],
          [
            "define",
            "q_eq",
            [
              "find",
              "?n",
              [
                "and",
                ["svc", "?n", "?m", "?a", "?ts"],
                ["=", "?m", ["func/hole", "h_var_eq"]],
                ["=", ["func/hole", "h_lit_eq"], 42],
                ["string/startsWith", "?n", ["func/hole", "h_op_str"]],
              ],
            ],
          ],
          [
            "define",
            "live_svc",
            ["find", "?n", ["svc", "?n", base, true, "?ts"]],
          ],
          { live_svc: "live_svc", q_eq: "q_eq" },
        ];
        const report = yield* runIncomplete(prog, stdlib);
        const byLabel = new Map(report.holes.map((h) => [h.label, h]));
        expect(byLabel.get("h_name")?.expectedType).toBe("string");
        expect(byLabel.get("h_ms")?.expectedType).toBe("number");
        expect(byLabel.get("h_active")?.expectedType).toBe("boolean");
        expect(byLabel.get("h_tags")?.expectedType).toBe("array");
        expect(byLabel.get("h_var_eq")?.expectedType).toBe("number");
        expect(byLabel.get("h_lit_eq")?.expectedType).toBe("number");
        expect(byLabel.get("h_op_str")?.expectedType).toBe("string");
        expect(
          (report.partialResult as Record<string, unknown>).live_svc
        ).toEqual(["api"]);
        expect(report.holes.every((h) => h.kind !== "runtime_error")).toBe(
          true
        );
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "propagates hole-bound defines inside fact, query, find, and rule without runtime_error while leaving quoted symbols and ?vars untouched",
    { okVal: smallInt },
    ({ okVal }) =>
      Effect.gen(function* () {
        const prog = [
          "begin",
          ["relation", "item", ["name", "score"]],
          ["relation", "quoted_rel", ["tag"]],
          ["define", "missing_score", ["func/hole", "missing_score", "number"]],
          [
            "fact",
            ["item", "good", okVal],
            ["item", "bad", "missing_score"],
            ["quoted_rel", ["quote", "missing_score"]],
          ],
          ["define", "live_rows", ["find", "?s", ["item", "good", "?s"]]],
          [
            "define",
            "hole_query",
            [
              "find",
              "?n",
              [
                "and",
                ["item", "?n", "?missing_score"],
                ["=", "?missing_score", "missing_score"],
              ],
            ],
          ],
          ["define", "quoted_rows", ["find", "?t", ["quoted_rel", "?t"]]],
          {
            hole_query: "hole_query",
            live_rows: "live_rows",
            quoted_rows: "quoted_rows",
          },
        ];
        const report = yield* runIncomplete(prog, stdlib);
        const out = report.partialResult as Record<string, unknown>;
        expect(out.live_rows).toEqual([okVal]);
        expect(out.quoted_rows).toEqual(["missing_score"]);
        expect(isTypedHoleValue(out.hole_query)).toBe(true);
        expect(report.holes.every((h) => h.kind !== "runtime_error")).toBe(
          true
        );
        expect(report.blockedRelations).toContain("item");
        expect(report.blockedRelations).not.toContain("quoted_rel");
        const srcHole = report.holes.find((h) => h.label === "missing_score");
        expect(srcHole).toBeDefined();
        const propQuery = report.holes.find(
          (h) => h.kind === "propagated" && h.label === "find"
        );
        expect(propQuery?.dependsOn).toContain(srcHole?.id);
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "enforces order-independent transitive blockedRelations and open-world CALM isolation across rule/not/aggregate/why/invariant/proof while keeping monotonic joins and clean relations live",
    {
      ruleBeforeFact: Schema.Boolean,
      v1: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 50 }))
      ),
      v2: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 }))
      ),
    },
    ({ ruleBeforeFact, v1, v2 }) =>
      Effect.gen(function* () {
        const decls = [
          ["relation", "node", ["id"]],
          ["relation", "metric", ["id", "val"]],
          ["relation", "high", ["id"]],
          ["relation", "total_val", ["sum"]],
          ["relation", "clean_num", ["n"]],
          ["relation", "clean_sum", ["s"]],
        ];
        const rules = [
          [
            "rule",
            ["high", "?id"],
            ["metric", "?id", "?v"],
            ["number/greaterThan", "?v", 9],
          ],
          [
            "rule",
            ["total_val", ["aggregate/sum", "?v"]],
            ["metric", "?id", "?v"],
          ],
          ["rule", ["clean_sum", ["aggregate/sum", "?n"]], ["clean_num", "?n"]],
        ];
        const facts = [
          [
            "fact",
            ["node", "a"],
            ["node", "b"],
            ["clean_num", v1],
            ["clean_num", v2],
          ],
          [
            "fact",
            ["metric", "a", v1],
            ["metric", "b", ["func/hole", "b_metric", "number"]],
          ],
        ];
        const prog = [
          "begin",
          ...decls,
          ...(ruleBeforeFact ? [...rules, ...facts] : [...facts, ...rules]),
          ["define", "mono_high", ["find", "?x", ["high", "?x"]]],
          [
            "define",
            "neg_high",
            ["find", "?x", ["and", ["node", "?x"], ["not", ["high", "?x"]]]],
          ],
          ["define", "blocked_agg", ["query", ["total_val", "?s"]]],
          ["define", "blocked_why", ["why", ["high", "a"]]],
          ["invariant", ["high", "missing_id"], { assert: "none" }],
          ["define", "blocked_proof", ["proof/prove", ["high", "a"]]],
          ["define", "clean_agg", ["find", "?s", ["clean_sum", "?s"]]],
          ["define", "clean_proof", ["proof/prove", ["clean_num", v1]]],
          {
            blocked_agg: "blocked_agg",
            blocked_proof: "blocked_proof",
            blocked_why: "blocked_why",
            clean_agg: "clean_agg",
            clean_proof: "clean_proof",
            mono_high: "mono_high",
            neg_high: "neg_high",
          },
        ];
        const report = yield* runIncomplete(prog, stdlib);
        const out = report.partialResult as Record<string, unknown>;
        const metricHole = report.holes.find((h) => h.label === "b_metric");
        expect(metricHole).toBeDefined();

        // Monotonic positive join over transitively blocked derived relation stays LIVE!
        expect(out.mono_high).toEqual(["a"]);
        // Unrelated clean relations stay 100% live (including aggregate & proof/prove)!
        expect(out.clean_agg).toEqual([v1 + v2]);
        expect((out.clean_proof as Record<string, unknown>).proved).toBe(true);

        // Non-monotonic not, aggregate over blocked relation, why, and proof/prove FAIL CLOSED with exact upstream hole ID!
        expect(isTypedHoleValue(out.neg_high)).toBe(true);
        expect(
          (out.neg_high as { dependsOn: readonly string[] }).dependsOn
        ).toContain(metricHole?.id);
        expect(isTypedHoleValue(out.blocked_agg)).toBe(true);
        expect(
          (out.blocked_agg as { dependsOn: readonly string[] }).dependsOn
        ).toContain(metricHole?.id);
        expect(isTypedHoleValue(out.blocked_why)).toBe(true);
        expect(
          (out.blocked_why as { dependsOn: readonly string[] }).dependsOn
        ).toContain(metricHole?.id);
        const invHole = report.holes.find(
          (h) => h.kind === "propagated" && h.label === "invariant"
        );
        expect(invHole?.dependsOn).toContain(metricHole?.id);
        const cert = out.blocked_proof as {
          blockedByHoles: readonly string[];
          proved: boolean;
          verdict: string;
        };
        expect(cert.proved).toBe(false);
        expect(cert.verdict).toBe("incomplete");
        expect(cert.blockedByHoles).toContain(metricHole?.id);
        expect(report.blockedRelations).toContain("metric");
        expect(report.blockedRelations).toContain("high");
        expect(report.blockedRelations).toContain("total_val");
        expect(report.blockedRelations).not.toContain("clean_num");
        expect(report.holes.every((h) => h.kind !== "runtime_error")).toBe(
          true
        );
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "keeps complete disjunctive rule derivations live while isolating non-monotonic negation and proofs over partially blocked rules",
    {
      spend: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
      ),
    },
    ({ spend }) =>
      Effect.gen(function* () {
        const prog = [
          "begin",
          ["relation", "user", ["id"]],
          ["relation", "tier", ["id", "plan"]],
          ["relation", "spend", ["id", "amt"]],
          ["relation", "eligible", ["id"]],
          [
            "fact",
            ["user", "alice"],
            ["user", "bob"],
            ["tier", "alice", "pro"],
            ["spend", "bob", spend],
          ],
          ["rule", ["eligible", "?u"], ["tier", "?u", "pro"]],
          [
            "rule",
            ["eligible", "?u"],
            ["spend", "?u", "?s"],
            ["number/greaterThan", "?s", ["func/hole", "min_spend", "number"]],
          ],
          ["define", "known_ok", ["find", "?u", ["eligible", "?u"]]],
          [
            "define",
            "ineligible",
            [
              "find",
              "?u",
              ["and", ["user", "?u"], ["not", ["eligible", "?u"]]],
            ],
          ],
          ["define", "cert", ["proof/prove", ["eligible", "alice"]]],
          { cert: "cert", ineligible: "ineligible", known_ok: "known_ok" },
        ];
        const report = yield* runIncomplete(prog, stdlib);
        const out = report.partialResult as Record<string, unknown>;
        const hole = report.holes.find((h) => h.label === "min_spend");
        expect(hole).toBeDefined();
        expect(out.known_ok).toEqual(["alice"]);
        expect(isTypedHoleValue(out.ineligible)).toBe(true);
        expect(
          (out.ineligible as { dependsOn: readonly string[] }).dependsOn
        ).toContain(hole?.id);
        expect((out.cert as { proved: boolean; verdict: string }).proved).toBe(
          false
        );
        expect((out.cert as { verdict: string }).verdict).toBe("incomplete");
        expect(report.holes.every((h) => h.kind !== "runtime_error")).toBe(
          true
        );
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "scopes counterfactual assuming holes locally without contaminating outer queries or proofs",
    { w: smallInt },
    ({ w }) =>
      Effect.gen(function* () {
        const prog = [
          "begin",
          ["relation", "node", ["id"]],
          ["relation", "edge", ["src", "dst", "w"]],
          ["fact", ["node", "a"], ["node", "b"], ["edge", "a", "b", w]],
          [
            "define",
            "inner_mono",
            [
              "assuming",
              ["fact", ["edge", "b", "c", ["func/hole", "cf_w", "number"]]],
              ["find", "?d", ["edge", "a", "?d", w]],
            ],
          ],
          [
            "define",
            "inner_neg",
            [
              "assuming",
              ["fact", ["edge", "b", "c", ["func/hole", "cf_w2", "number"]]],
              [
                "find",
                "?n",
                ["and", ["node", "?n"], ["not", ["edge", "b", "?n", w]]],
              ],
            ],
          ],
          [
            "define",
            "inner_bare_neg",
            [
              "assuming",
              ["fact", ["edge", "b", "c", ["func/hole", "cf_w3", "number"]]],
              ["not", ["edge", "b", "c", w]],
            ],
          ],
          [
            "define",
            "inner_bare_pos",
            [
              "assuming",
              ["fact", ["edge", "b", "c", ["func/hole", "cf_w4", "number"]]],
              ["edge", "a", "b", w],
            ],
          ],
          [
            "define",
            "outer_neg",
            [
              "find",
              "?n",
              ["and", ["node", "?n"], ["not", ["edge", "b", "?n", w]]],
            ],
          ],
          ["define", "outer_proof", ["proof/prove", ["edge", "a", "b", w]]],
          {
            inner_bare_neg: "inner_bare_neg",
            inner_bare_pos: "inner_bare_pos",
            inner_mono: "inner_mono",
            inner_neg: "inner_neg",
            outer_neg: "outer_neg",
            outer_proof: "outer_proof",
          },
        ];
        const report = yield* runIncomplete(prog, stdlib);
        const out = report.partialResult as Record<string, unknown>;
        expect(out.inner_mono).toEqual(["b"]);
        expect(out.inner_bare_pos).toBe(true);
        expect(isTypedHoleValue(out.inner_neg)).toBe(true);
        expect(isTypedHoleValue(out.inner_bare_neg)).toBe(true);
        // Outer queries and proofs stay 100% live and uncontaminated by assuming holes!
        expect(out.outer_neg).toEqual(["a", "b"]);
        expect((out.outer_proof as { proved: boolean }).proved).toBe(true);
        expect(report.blockedRelations).not.toContain("edge");
        expect(report.holes.every((h) => h.kind !== "runtime_error")).toBe(
          true
        );
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "filling a Datalog fact hole restores exact strict run() parity across monotonic joins, negation, aggregates, why, and proof/prove",
    {
      aVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 50 }))
      ),
      fillVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
      ),
    },
    ({ aVal, fillVal }) =>
      Effect.gen(function* () {
        const prog = [
          "begin",
          ["schema", "MRow", { id: "value/string?", val: "value/integer?" }],
          ["relation", "node", ["id"]],
          ["relation", "m", ["id", "val"], { schema: "MRow" }],
          ["relation", "big", ["id"]],
          ["relation", "m_sum", ["s"]],
          [
            "rule",
            ["big", "?id"],
            ["m", "?id", "?v"],
            ["number/greaterThan", "?v", 9],
          ],
          ["rule", ["m_sum", ["aggregate/sum", "?v"]], ["m", "?id", "?v"]],
          ["fact", ["node", "a"], ["node", "b"]],
          ["fact", ["m", "a", aVal], ["m", "b", ["func/hole", "b_val"]]],
          ["define", "big_ids", ["find", "?x", ["big", "?x"]]],
          [
            "define",
            "not_big",
            ["find", "?x", ["and", ["node", "?x"], ["not", ["big", "?x"]]]],
          ],
          ["define", "tot", ["find", "?s", ["m_sum", "?s"]]],
          ["define", "cert", ["proof/prove", ["big", "a"]]],
          { big_ids: "big_ids", cert: "cert", not_big: "not_big", tot: "tot" },
        ];
        const before = yield* runIncomplete(prog, stdlib);
        const hole = before.holes.find((h) => h.label === "b_val");
        expect(hole?.expectedType).toBe("number");
        const beforeOut = before.partialResult as Record<string, unknown>;
        expect(beforeOut.big_ids).toEqual(["a"]);
        expect(isTypedHoleValue(beforeOut.not_big)).toBe(true);
        expect(isTypedHoleValue(beforeOut.tot)).toBe(true);
        expect((beforeOut.cert as { verdict: string }).verdict).toBe(
          "incomplete"
        );

        const filledSrc = fillHoleAtPointer(
          JSON.stringify(prog),
          hole?.pointer ?? "",
          String(fillVal)
        );
        expect(filledSrc).not.toBeNull();
        const filledAst = JSON.parse(filledSrc as string);
        const strictOut = yield* run(filledAst, stdlib);
        const after = yield* runIncomplete(filledAst, stdlib);
        expect(after.complete).toBe(true);
        expect(after.holes).toEqual([]);
        expect(after.blockedRelations).toEqual([]);
        expect(after.partialResult).toEqual(strictOut);
        expect((after.partialResult as Record<string, unknown>).tot).toEqual([
          aVal + fillVal,
        ]);
        expect(
          (
            (after.partialResult as Record<string, unknown>).cert as {
              proved: boolean;
            }
          ).proved
        ).toBe(true);
      }),
    { arbitrary: { runs: 16 } }
  );
});

it.effect.prop(
  "complete preview exposes its lexical bindings exactly once, matching ordinary evaluation",
  { key: smallInt },
  ({ key }) =>
    Effect.gen(function* () {
      const program = [
        "begin",
        ["define", "current", key],
        ["relation", "recorded", ["id"]],
        ["fact", ["recorded", key]],
        ["query", ["recorded", "current"]],
      ];
      const captured: unknown[] = [];
      const preview = yield* runIncomplete(program, stdlib, {
        onTopEnvironment: (scope) =>
          captured.push(scope.bindings.get("current")),
      });
      expect(preview.complete).toBe(true);
      expect(preview.partialResult).toEqual(yield* run(program, stdlib));
      expect(captured).toEqual([key]);
    }),
  { arbitrary: { runs: 5 } }
);
