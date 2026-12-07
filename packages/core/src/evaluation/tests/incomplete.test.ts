import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

  it.effect(
    "core formal-spec.lion.json and tla-model.lion.json pass every proof and TLA+ check",
    () =>
      Effect.gen(function* () {
        const root = resolve(import.meta.dirname, "../../../typed-hole");
        const formal = JSON.parse(
          readFileSync(resolve(root, "formal-spec.lion.json"), "utf8")
        );
        const tla = JSON.parse(
          readFileSync(resolve(root, "tla-model.lion.json"), "utf8")
        );
        const formalChecks = (yield* run(formal, stdlib)) as readonly {
          readonly holds: boolean;
          readonly name: string;
          readonly valid: boolean;
        }[];
        const tlaChecks = (yield* run(tla, stdlib)) as readonly {
          readonly holds: boolean;
          readonly name: string;
          readonly valid: boolean;
        }[];
        expect(formalChecks.length).toBeGreaterThanOrEqual(4);
        expect(tlaChecks.length).toBeGreaterThanOrEqual(4);
        for (const c of [...formalChecks, ...tlaChecks]) {
          expect(c.holds, `failed holds: ${c.name}`).toBe(true);
          expect(c.valid, `failed valid: ${c.name}`).toBe(true);
        }
      })
  );
});
