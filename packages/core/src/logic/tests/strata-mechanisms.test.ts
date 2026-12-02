import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { extractHoles, lint } from "@/analysis/lint";
import {
  remainingRuntimeChecks,
  shouldElideSite,
} from "@/evaluation/contract-elision-kernel";
import { run } from "@/evaluation/evaluate";
import { markProvenSite } from "@/evaluation/special-forms/lambda";
import {
  arenaNextSize,
  isValidRlimit,
  nextRlimitUsed,
  rlimitExceeded,
} from "@/logic/smt-arena-kernel";
import {
  createReleaseCertificate,
  verifyReleaseCertificate,
} from "@/logic/verify";
import { classifyVerdictCode, meetsRequireProven } from "@/logic/verify-kernel";
import { stdlib } from "@/modules";
import {
  mockAllowed,
  sharedStepValid,
  virtualClockAdvance,
} from "@/modules/lib/mock-kernel";
import type { LionExpressionType } from "@/schemas/lion-expression";
import { scaledTestTimeoutMs } from "./programs";

const intBetween = (min: number, max: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: min, maximum: max }))
  );

const ident = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,8}$/))
);

const OPTIONS = {
  arbitrary: { runs: 40 },
  timeout: scaledTestTimeoutMs(30_000),
};

describe("Strata verified kernels and core mechanisms", () => {
  it.prop(
    "smt-arena-kernel deduplicates repeated sub-expressions and enforces monotonic rlimit",
    {
      alreadyPresent: Arbitrary.schema(Schema.Boolean),
      budget: intBetween(1, 50),
      size: intBetween(0, 100),
      step: intBetween(0, 60),
      used: intBetween(0, 50),
    },
    ({ alreadyPresent, budget, size, step, used }) => {
      expect(isValidRlimit(budget)).toBe(true);
      expect(isValidRlimit(0)).toBe(false);
      expect(arenaNextSize(size, alreadyPresent)).toBe(
        alreadyPresent ? size : size + 1
      );
      const next = nextRlimitUsed(used, step);
      expect(next).toBe(used + step);
      expect(rlimitExceeded(next, budget)).toBe(next > budget);
    },
    OPTIONS
  );

  it.prop(
    "contract-elision-kernel elides only proven sites when enabled and preserves non-negative check counts",
    {
      elided: intBetween(0, 20),
      enabled: Arbitrary.schema(Schema.Boolean),
      extra: intBetween(0, 20),
      siteProven: Arbitrary.schema(Schema.Boolean),
    },
    ({ elided, enabled, extra, siteProven }) => {
      expect(shouldElideSite(siteProven, enabled)).toBe(siteProven && enabled);
      expect(remainingRuntimeChecks(elided + extra, elided)).toBe(extra);
    },
    OPTIONS
  );

  it.prop(
    "verify-kernel classifies all 5 graduated verdicts and enforces requireProven strictly",
    {
      allowAssumed: Arbitrary.schema(Schema.Boolean),
      allProved: Arbitrary.schema(Schema.Boolean),
      hasAssumed: Arbitrary.schema(Schema.Boolean),
      hasFailure: Arbitrary.schema(Schema.Boolean),
      hasHole: Arbitrary.schema(Schema.Boolean),
    },
    ({ allowAssumed, allProved, hasAssumed, hasFailure, hasHole }) => {
      const code = classifyVerdictCode(
        hasFailure,
        hasHole,
        hasAssumed,
        allProved
      );
      expect([0, 1, 2, 3, 4]).toContain(code);
      expect(meetsRequireProven(code, allowAssumed)).toBe(
        code === 4 || (code === 2 && allowAssumed)
      );
      if (hasFailure) {
        expect(code).toBe(0);
        expect(meetsRequireProven(code, true)).toBe(false);
      } else if (hasHole) {
        expect(code).toBe(1);
        expect(meetsRequireProven(code, true)).toBe(false);
      } else if (hasAssumed) {
        expect(code).toBe(2);
      } else if (allProved) {
        expect(code).toBe(4);
      } else {
        expect(code).toBe(3);
      }
    },
    OPTIONS
  );

  it.prop(
    "mock-kernel gates mock construction to testMode, preserves virtual clock monotonicity, and enforces single-step shared atomicity",
    {
      delta: intBetween(-50, 200),
      now: intBetween(0, 1000),
      reads: intBetween(0, 3),
      testMode: Arbitrary.schema(Schema.Boolean),
      writes: intBetween(0, 3),
    },
    ({ delta, now, reads, testMode, writes }) => {
      expect(mockAllowed(testMode)).toBe(testMode);
      const target = now + delta;
      const next = virtualClockAdvance(now, target);
      expect(next).toBeGreaterThanOrEqual(now);
      expect(next).toBe(Math.max(now, target));
      expect(sharedStepValid(reads, writes)).toBe(
        writes <= 1 && (writes === 0 || reads === 0)
      );
    },
    OPTIONS
  );

  it.effect.prop(
    "func/hole extracts statically with extractHoles and fails catchably with HoleError at runtime",
    {
      name: ident,
      prefix: Arbitrary.schema(
        Schema.Literals(["todo_", "pending_", "conflict_"])
      ),
    },
    ({ name, prefix }) =>
      Effect.gen(function* () {
        const holeName = `${prefix}${name}`;
        const expr: LionExpressionType = [
          "begin",
          [
            "define",
            "stub",
            ["lambda", ["x"], ["func/hole", holeName, "value/integer?"]],
          ],
          [
            "func/catch",
            ["lambda", [], ["stub", 1]],
            ["lambda", ["e"], ["object/get", "e", "failure"]],
          ],
        ];
        const holes = extractHoles(expr);
        expect(holes.length).toBe(1);
        expect(holes[0]?.name).toBe(holeName);
        let expectedKind: "hole" | "pending" | "conflict" = "hole";
        if (prefix === "pending_") {
          expectedKind = "pending";
        } else if (prefix === "conflict_") {
          expectedKind = "conflict";
        }
        expect(holes[0]?.kind).toBe(expectedKind);
        const caught = (yield* run(
          [
            "begin",
            [
              "define",
              "stub",
              ["lambda", ["x"], ["func/hole", holeName, "value/integer?"]],
            ],
            ["func/catch", ["lambda", [], ["stub", 1]], ["lambda", ["e"], "e"]],
          ],
          stdlib
        )) as { failure: string; message: string };
        expect(caught.failure).toBe("LogicError");
        expect(caught.message).toContain(holeName);
      }),
    OPTIONS
  );

  it.effect.prop(
    "func/mock works deterministically in testMode and refuses production construction",
    {
      init: intBetween(-50, 50),
      step: intBetween(1, 25),
      testMode: Arbitrary.schema(Schema.Boolean),
    },
    ({ init, step, testMode }) =>
      Effect.gen(function* () {
        const expr: LionExpressionType = [
          "begin",
          [
            "define",
            "m",
            [
              "func/mock",
              {
                methods: {
                  add: {
                    returns: [
                      "lambda",
                      ["st", "args"],
                      ["object/get", "st", "n"],
                    ],
                    update: [
                      "lambda",
                      ["st", "args"],
                      {
                        n: [
                          "number/add",
                          ["object/get", "st", "n"],
                          ["array/at", "args", 0],
                        ],
                      },
                    ],
                  },
                },
                model: { n: init },
                testMode,
              },
            ],
          ],
          ["define", "addFn", ["object/get", "m", ["quote", "add"]]],
          ["addFn", step],
        ];
        const result = yield* Effect.result(run(expr, stdlib));
        if (testMode) {
          expect(result._tag).toBe("Success");
          if (result._tag === "Success") {
            expect(result.success).toBe(init + step);
          }
        } else {
          expect(result._tag).toBe("Failure");
        }
      }),
    OPTIONS
  );

  it.effect.prop(
    "time/virtual-clock advances deterministically across scheduled timers in order",
    {
      d1: intBetween(1, 500),
      d2: intBetween(1, 500),
      start: intBetween(0, 1000),
    },
    ({ d1, d2, start }) =>
      Effect.gen(function* () {
        const expr: LionExpressionType = [
          "begin",
          ["define", "clk", ["time/virtual-clock", start]],
          ["define", "sched", ["object/get", "clk", "schedule"]],
          ["define", "advNext", ["object/get", "clk", "advanceNext"]],
          ["define", "nowFn", ["object/get", "clk", "now"]],
          ["sched", d1, "first"],
          ["sched", d2, "second"],
          ["define", "r1", ["advNext"]],
          ["define", "r2", ["advNext"]],
          {
            finalNow: ["nowFn"],
            t1: ["object/get", "r1", "now"],
            t2: ["object/get", "r2", "now"],
          },
        ];
        const res = (yield* run(expr, stdlib)) as {
          finalNow: number;
          t1: number;
          t2: number;
        };
        const minAt = start + Math.min(d1, d2);
        const maxAt = start + Math.max(d1, d2);
        expect(res.t1).toBe(minAt);
        expect(res.t2).toBe(maxAt);
        expect(res.finalNow).toBe(maxAt);
      }),
    OPTIONS
  );

  it.effect.prop(
    "named bound ACI merge lambdas work in relation { merge } and certify under proof/laws",
    {
      a: intBetween(-100, 100),
      b: intBetween(-100, 100),
      c: intBetween(-100, 100),
    },
    ({ a, b, c }) =>
      Effect.gen(function* () {
        const expr: LionExpressionType = [
          "begin",
          [
            "define",
            "capMax",
            [
              "lambda",
              ["x", "y"],
              ["cond", [["number/greaterThan", "x", "y"], "x"], ["else", "y"]],
            ],
          ],
          [
            "relation",
            "scores",
            ["k", "v"],
            { key: "k", merge: { v: "capMax" } },
          ],
          ["fact", ["scores", "p", a], ["scores", "p", b], ["scores", "p", c]],
          [
            "define",
            "cert",
            [
              "proof/laws",
              {
                domain: "value/integer?",
                laws: ["quote", ["associative", "commutative", "idempotent"]],
                op: "capMax",
              },
            ],
          ],
          {
            best: ["find", "?v", ["scores", "p", "?v"]],
            proved: ["object/get", "cert", "proved"],
            valid: ["proof/valid?", "cert"],
          },
        ];
        const res = (yield* run(expr, stdlib)) as {
          best: number[];
          proved: boolean;
          valid: boolean;
        };
        expect(res.best).toEqual([Math.max(a, b, c)]);
        expect(res.proved).toBe(true);
        expect(res.valid).toBe(true);
      }),
    { arbitrary: { runs: 15 }, timeout: scaledTestTimeoutMs(30_000) }
  );

  it.effect.prop(
    "proof/prove marks tautological schema-only postconditions trivial: true while leaving substantive theorems non-trivial",
    { k: intBetween(1, 50) },
    ({ k }) =>
      Effect.gen(function* () {
        const triv = (yield* run(
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?x"],
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  ["not", ["schema/fits?", "?x", "value/integer?"]],
                ],
              ],
            ],
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(triv.proved).toBe(true);
        expect(triv.trivial).toBe(true);

        const real = (yield* run(
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?x"],
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  ["number/greaterThan", "?x", k],
                  ["number/lessThan", "?x", 0],
                ],
              ],
            ],
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(real.proved).toBe(true);
        expect(real.trivial).not.toBe(true);

        // Substantive theorem with both a schema/fits? premise, a numeric premise, and a negated postcondition must not be misclassified as trivial.
        const realWithNeg = (yield* run(
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?x"],
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  ["number/greaterThan", "?x", k],
                  ["not", ["number/greaterThan", "?x", 0]],
                ],
              ],
            ],
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(realWithNeg.proved).toBe(true);
        expect(realWithNeg.trivial).not.toBe(true);
      }),
    { arbitrary: { runs: 15 }, timeout: scaledTestTimeoutMs(30_000) }
  );

  it.effect.prop(
    "proof/smt reports hash-consed arenaNodes and enforces deterministic rlimit budgets",
    {
      budget: intBetween(1, 3),
      n: intBetween(1, 20),
    },
    ({ budget, n }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/smt",
            {
              formula: ["quote", ["and", [">=", "x", n], ["<", "x", n]]],
              rlimit: 500,
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(res.satisfiable).toBe(false);
        expect(typeof res.arenaNodes).toBe("number");
        expect(Number(res.arenaNodes)).toBeGreaterThan(0);
        expect(typeof res.rlimitUsed).toBe("number");

        const capped = (yield* run(
          [
            "proof/smt",
            {
              formula: [
                "quote",
                [
                  "and",
                  ["or", "a", "b", "c"],
                  ["or", ["not", "a"], "b", "d"],
                  ["or", "a", ["not", "b"], "e"],
                  ["or", ["not", "c"], ["not", "d"], ["not", "e"]],
                ],
              ],
              rlimit: budget,
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect([true, false, "unknown"]).toContain(capped.satisfiable);
        expect(typeof capped.rlimitUsed).toBe("number");
      }),
    { arbitrary: { runs: 15 }, timeout: scaledTestTimeoutMs(30_000) }
  );

  it.effect.prop(
    "proof/verify finds counterexamples via deterministic fuzzer fallback and certificates detect artifact tampering",
    {
      badThreshold: intBetween(2, 10),
      payload: ident,
    },
    ({ badThreshold, payload }) =>
      Effect.gen(function* () {
        const failed = (yield* run(
          [
            "proof/verify",
            {
              ensures: [
                "lambda",
                ["x", "r"],
                ["number/lessThan", "r", badThreshold],
              ],
              fn: ["lambda", ["x"], ["number/multiply", "x", "x"]],
              fuzzCases: 30,
              name: "sq",
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(failed.verdict).toBe("failed");
        expect(failed.meetsRequireProven).toBe(false);

        const cert = createReleaseCertificate(`{"id":"${payload}"}`, [
          {
            codeHash: "abc12345",
            interfaceHash: "def67890",
            name: payload,
            verdict: "proven",
          },
        ]);
        expect(
          verifyReleaseCertificate(cert, `{"id":"${payload}"}`).valid
        ).toBe(true);
        expect(
          verifyReleaseCertificate(cert, `{"id":"${payload}-tampered"}`).valid
        ).toBe(false);
      }),
    { arbitrary: { runs: 20 }, timeout: scaledTestTimeoutMs(30_000) }
  );

  it.effect.prop(
    "lint detects prose_claim (under --claims), unclosed_resource, and shared_toctou_race",
    {
      relName: ident,
      resName: ident,
    },
    ({ relName, resName }) =>
      Effect.gen(function* () {
        const proseProg: LionExpressionType = [
          "begin",
          [
            "relation",
            relName,
            ["id", "amt"],
            { description: "Account balances are never negative" },
          ],
        ];
        const withoutClaims = yield* lint(proseProg);
        const withClaims = yield* lint(proseProg, [], undefined, {
          claims: true,
        });
        expect(
          withoutClaims.some((w) => w.warning.startsWith("prose-claim:"))
        ).toBe(false);
        expect(
          withClaims.some((w) => w.warning.startsWith("prose-claim:"))
        ).toBe(true);

        const resourceProg: LionExpressionType = [
          "begin",
          ["define", resName, ["open-handle", "a.txt"]],
          [
            "cond",
            [
              ["=", "flag", true],
              ["close-handle", resName],
            ],
            ["else", 0],
          ],
        ];
        const resWarnings = yield* lint(resourceProg);
        expect(
          resWarnings.some((w) => w.warning.startsWith("unclosed-resource:"))
        ).toBe(true);

        const toctouProg: LionExpressionType = [
          "begin",
          ["shared/read", relName],
          ["shared/write", relName, 1],
        ];
        const toctouWarnings = yield* lint(toctouProg);
        expect(
          toctouWarnings.some((w) =>
            w.warning.startsWith("shared-toctou-race:")
          )
        ).toBe(true);
      }),
    OPTIONS
  );

  it.effect.prop(
    "Lambda provenSites elides only proven return site checks without dropping unproven checks",
    {
      elideReturn: Arbitrary.schema(Schema.Boolean),
      n: intBetween(-50, -1),
    },
    ({ elideReturn, n }) =>
      Effect.gen(function* () {
        const fn = yield* run(
          [
            "lambda",
            [["x", "value/integer?"]],
            "x",
            [
              "schema/allOf",
              "value/integer?",
              ["lambda", ["v"], ["number/greaterThan", "v", 0]],
            ],
          ],
          stdlib
        );
        if (elideReturn) {
          expect(markProvenSite(fn, "return")).toBe(true);
        }
        const res = yield* Effect.result(run(["f", n], { ...stdlib, f: fn }));
        if (elideReturn) {
          expect(res._tag).toBe("Success");
          if (res._tag === "Success") {
            expect(res.success).toBe(n);
          }
        } else {
          expect(res._tag).toBe("Failure");
        }
      }),
    OPTIONS
  );
});
