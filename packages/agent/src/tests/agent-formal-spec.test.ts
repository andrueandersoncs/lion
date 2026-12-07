import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";

interface ProofCheckRow {
  readonly detail: string;
  readonly name: string;
  readonly proved: boolean;
  readonly valid: boolean;
}

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 50 }))
);

describe("@lionlang/agent standalone formal-spec.lion.json and tla-model.lion.json", () => {
  it.effect(
    "certifies every proof/prove, proof/bounds, proof/smt, proof/invariant, proof/bmc, proof/liveness, and proof/refines obligation",
    () =>
      Effect.gen(function* () {
        const formalPath = join(
          import.meta.dirname,
          "..",
          "formal-spec.lion.json"
        );
        const tlaPath = join(import.meta.dirname, "..", "tla-model.lion.json");

        const formalProg = JSON.parse(readFileSync(formalPath, "utf8"));
        const tlaProg = JSON.parse(readFileSync(tlaPath, "utf8"));

        const formalRows = (yield* run(
          formalProg,
          stdlib
        )) as readonly ProofCheckRow[];
        expect(formalRows.length).toBeGreaterThanOrEqual(5);
        for (const row of formalRows) {
          expect(row.proved, `formal-spec ${row.name}: ${row.detail}`).toBe(
            true
          );
          expect(row.valid, `formal-spec valid ${row.name}`).toBe(true);
        }

        const tlaRows = (yield* run(
          tlaProg,
          stdlib
        )) as readonly ProofCheckRow[];
        expect(tlaRows.length).toBeGreaterThanOrEqual(4);
        for (const row of tlaRows) {
          expect(row.proved, `tla-model ${row.name}: ${row.detail}`).toBe(true);
          expect(row.valid, `tla-model valid ${row.name}`).toBe(true);
        }
      })
  );

  it.effect.prop(
    "formal-spec arch_policy_gate_clean and can_dispatch_turn remain fail-closed across random inputs",
    {
      anchorProblems: smallInt,
      budgetCents: smallInt,
      cycles: smallInt,
      layerViolations: smallInt,
      maxTurns: smallInt,
      spentCents: smallInt,
      turnsUsed: smallInt,
    },
    ({
      anchorProblems,
      budgetCents,
      cycles,
      layerViolations,
      maxTurns,
      spentCents,
      turnsUsed,
    }) =>
      Effect.gen(function* () {
        const formalPath = join(
          import.meta.dirname,
          "..",
          "formal-spec.lion.json"
        );
        const formalProg = JSON.parse(
          readFileSync(formalPath, "utf8")
        ) as unknown[];
        const defsOnly = formalProg.slice(0, 5);
        const res = (yield* run(
          [
            ...defsOnly,
            [
              "array/make",
              [
                "can_dispatch_turn",
                turnsUsed,
                maxTurns,
                spentCents,
                budgetCents,
                0,
              ],
              [
                "arch_policy_gate_clean",
                layerViolations,
                cycles,
                anchorProblems,
              ],
            ],
          ],
          stdlib
        )) as readonly [number, number];
        const expectedTurn =
          turnsUsed < maxTurns && spentCents <= budgetCents ? 1 : 0;
        const expectedGate =
          layerViolations === 0 && cycles === 0 && anchorProblems === 0 ? 1 : 0;
        expect(res[0]).toBe(expectedTurn);
        expect(res[1]).toBe(expectedGate);
      }),
    { arbitrary: { runs: 25 } }
  );
});
