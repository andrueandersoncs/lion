import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { verifyPartition } from "../../integrity.ts";
import { mutationResult } from "../mutation-runner.ts";
import { between } from "./generators.ts";

describe("Verification integrity", () => {
  it.effect.prop(
    "classification must cover every independent input once",
    { id: between(1, 99) },
    ({ id }) =>
      Effect.promise(async () => {
        const universe = [0, id];
        expect(
          await verifyPartition(universe, [
            [0, "metric"],
            [id, "proof"],
          ])
        ).toBe(true);
        expect(
          await verifyPartition(universe, [
            [0, "metric"],
            [0, "proof"],
          ])
        ).toBe(false);
        expect(
          await verifyPartition(universe, [
            [0, "metric"],
            [id, "unknown"],
          ])
        ).toBe(false);
        expect(await verifyPartition(universe, [[0, "metric"]])).toBe(false);
        expect(await verifyPartition([], [])).toBe(false);
      }),
    { arbitrary: { runs: 5 } }
  );
  it.prop(
    "only a complete test report with failed assertions counts as a detection",
    { passed: Schema.Boolean },
    ({ passed }) => {
      const sample = {
        success: passed,
        numTotalTests: 1,
        numFailedTests: Number(!passed),
        numPassedTests: Number(passed),
        testResults: [
          { assertionResults: [{ status: passed ? "passed" : "failed" }] },
        ],
      };
      expect(mutationResult(passed ? 0 : 1, sample)).toBe(passed);
      expect(() => mutationResult(null, sample)).toThrow();
      expect(() => mutationResult(1, { ...sample, testResults: [] })).toThrow();
      expect(() =>
        mutationResult(1, { ...sample, numTotalTests: 5 })
      ).toThrow();
    }
  );
});
