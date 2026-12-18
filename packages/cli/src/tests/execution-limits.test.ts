import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { LionRuntimeSession } from "@lionlang/server";
import { Effect, Schema } from "effect";
import {
  buildExecutionLimits,
  isPositiveLimitValue,
  validateExecutionLimits,
} from "../execution-limits-kernel.ts";

const intRange = (min: number, max: number) =>
  Schema.Int.pipe(
    Schema.check(Schema.isBetween({ maximum: max, minimum: min }))
  );

const CLI_BIN = resolve(import.meta.dirname, "../bin.ts");

describe("CLI execution-limits-kernel and cooperative --max-ms / --fuel enforcement", () => {
  it.prop(
    "isPositiveLimitValue and validateExecutionLimits reject non-positive budgets and map --max-ms to maxDurationMs",
    {
      maxFacts: intRange(-10, 500),
      maxMs: intRange(-10, 500),
      maxSteps: intRange(-10, 500),
    },
    ({ maxFacts, maxMs, maxSteps }) => {
      expect(isPositiveLimitValue(maxMs)).toBe(maxMs > 0);
      const err = validateExecutionLimits(maxSteps, maxMs, maxFacts);
      if (maxSteps > 0 && maxMs > 0 && maxFacts > 0) {
        expect(err).toBeUndefined();
        const limits = buildExecutionLimits(maxSteps, maxMs, maxFacts);
        expect(limits).toEqual({
          maxDurationMs: maxMs,
          maxFacts,
          maxSteps,
        });
      } else {
        expect(err).toBeDefined();
      }
    }
  );

  it("returns undefined limits when no flags are provided and validates single flags", () => {
    expect(
      buildExecutionLimits(undefined, undefined, undefined)
    ).toBeUndefined();
    expect(buildExecutionLimits(undefined, 250, undefined)).toEqual({
      maxDurationMs: 250,
    });
    expect(validateExecutionLimits(undefined, 0, undefined)).toContain(
      "--max-ms"
    );
    expect(validateExecutionLimits(-1, undefined, undefined)).toContain(
      "--fuel"
    );
    expect(validateExecutionLimits(undefined, undefined, 0)).toContain(
      "--max-facts"
    );
  });

  it("enforces --max-ms and canonical --fuel (rejecting removed --max-steps) on the live lion CLI", () => {
    const okRun = spawnSync(
      "bun",
      [CLI_BIN, "--max-ms", "1000", "--eval", '["+", 20, 22]'],
      { encoding: "utf8" }
    );
    expect(okRun.status).toBe(0);
    expect(okRun.stdout.trim()).toBe("42");

    const invalidRun = spawnSync(
      "bun",
      [CLI_BIN, "--max-ms", "0", "--eval", '["+", 1, 1]'],
      { encoding: "utf8" }
    );
    expect(invalidRun.status).not.toBe(0);
    expect(invalidRun.stderr + invalidRun.stdout).toContain("--max-ms");

    const heavyProgram = JSON.stringify([
      "let",
      [
        [
          "fib",
          [
            "fn",
            ["n"],
            [
              "if",
              ["<", "n", 2],
              "n",
              ["+", ["fib", ["-", "n", 1]], ["fib", ["-", "n", 2]]],
            ],
          ],
        ],
      ],
      ["fib", 28],
    ]);

    const interruptedRun = spawnSync(
      "bun",
      [CLI_BIN, "--max-ms", "1", "--eval", heavyProgram],
      { encoding: "utf8" }
    );
    expect(interruptedRun.status).not.toBe(0);
    expect(
      (interruptedRun.stderr + interruptedRun.stdout).toLowerCase()
    ).toContain("duration");

    const fuelRun = spawnSync(
      "bun",
      [CLI_BIN, "--fuel", "20", "--eval", heavyProgram],
      { encoding: "utf8" }
    );
    expect(fuelRun.status).not.toBe(0);
    expect((fuelRun.stderr + fuelRun.stdout).toLowerCase()).toContain("fuel");

    const removedAliasRun = spawnSync(
      "bun",
      [CLI_BIN, "--max-steps", "20", "--eval", '["+", 1, 1]'],
      { encoding: "utf8" }
    );
    expect(removedAliasRun.status).not.toBe(0);
    expect(removedAliasRun.stderr + removedAliasRun.stdout).toContain(
      "max-steps"
    );
  });

  it.effect.prop(
    "LionRuntimeSession enforces maxFacts, maxDurationMs, and surfaces scopeDomain",
    { maxFacts: intRange(1, 4) },
    ({ maxFacts }) =>
      Effect.promise(async () => {
        const session = await LionRuntimeSession.create({
          fuelBudget: 10_000_000,
          maxDurationMs: 2,
          maxFacts,
          scopeDomain: "audit-scope",
        });
        const inspected = await session.inspect();
        expect(inspected.scopeDomain).toBe("audit-scope");

        const withinProg = [
          "begin",
          ["rel", "item", ["quote", ["int"]]],
          ...Array.from({ length: maxFacts }, (_, i) => ["fact", "item", i]),
        ];
        const okRes = await session.commit(withinProg);
        expect(okRes.changed).toBe(true);

        await expect(
          session.commit(["fact", "item", maxFacts + 1])
        ).rejects.toThrow(/maxFacts/);

        const heavy = [
          "let",
          [
            [
              "fib",
              [
                "fn",
                ["n"],
                [
                  "if",
                  ["<", "n", 2],
                  "n",
                  ["+", ["fib", ["-", "n", 1]], ["fib", ["-", "n", 2]]],
                ],
              ],
            ],
          ],
          ["fib", 28],
        ];
        expect(() => session.evalReadOnly(heavy)).toThrow(/duration/i);
      }),
    { arbitrary: { runs: 4 } }
  );
});
