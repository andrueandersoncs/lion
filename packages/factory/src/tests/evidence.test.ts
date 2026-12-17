import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { runFactoryCli } from "../cli.ts";
import { completeEvidence, intentRequirements } from "../evidence.ts";
import { evalLion } from "../lion-runtime.ts";
import { acceptRollout } from "../runtime-kernel.ts";

describe("Independent Factory evidence", () => {
  it.prop(
    "dropping, duplicating, invalidating or weakening any required obligation rejects the bundle",
    {
      index: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({
            minimum: 0,
            maximum: intentRequirements.length - 1,
          })
        )
      ),
    },
    ({ index }) => {
      const rows = intentRequirements.map((name) => ({
        name,
        proved: true,
        vacuous: false,
        valid: true,
      }));
      expect(completeEvidence(intentRequirements, rows)).toBe(true);
      for (const change of [
        { valid: false },
        { proved: false },
        { vacuous: true },
        { name: "missing" },
      ]) {
        expect(
          completeEvidence(
            intentRequirements,
            rows.map((r, i) => (i === index ? { ...r, ...change } : r))
          )
        ).toBe(false);
      }
      const partial = rows.filter((_, i) => i !== index);
      expect(completeEvidence(intentRequirements, partial)).toBe(false);
      expect(
        completeEvidence(intentRequirements, [
          ...partial,
          ...partial.slice(0, 1),
        ])
      ).toBe(false);
      expect(completeEvidence([], [])).toBe(false);
    }
  );
  it.prop(
    "each rollout requires all three independent signals",
    { worker: Schema.Boolean, world: Schema.Boolean, scores: Schema.Boolean },
    ({ worker, world, scores }) => {
      expect(acceptRollout(worker, world, scores)).toBe(
        [worker, world, scores].every(Boolean)
      );
    }
  );
  it.effect.prop(
    "rejects unknown options before contacting any worker",
    {
      cmd: Arbitrary.schema(
        Schema.Literals([
          "bench",
          "validate",
          "intent-verify",
          "start",
          "scout",
          "diff",
        ])
      ),
    },
    ({ cmd }) =>
      Effect.promise(async () => {
        expect(
          await runFactoryCli([cmd, "lion-factory-bench", "--unsupported"])
        ).toBe(2);
      }),
    { arbitrary: { runs: 6 } }
  );
  it.effect(
    "proves acceptance before landing and finds the bypass in one step",
    () =>
      Effect.promise(async () => {
        const model = JSON.parse(
          readFileSync(
            join(import.meta.dirname, "../lion/acceptance-model.json"),
            "utf8"
          )
        );
        const result = await evalLion(model);
        expect(result).toMatchObject({
          invariant: true,
          bounded: true,
          fairProgress: true,
          refines: true,
          liveValid: true,
          safetyValid: true,
          refinementValid: true,
          bug: {
            proved: false,
            depth: 1,
            trace: [
              { phase: 0, accepted: 0 },
              { phase: 2, accepted: 0 },
            ],
          },
        });
      })
  );
});
