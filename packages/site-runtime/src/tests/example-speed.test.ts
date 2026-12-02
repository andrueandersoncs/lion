import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  effectiveExampleMs,
  HARD_WALL_EXAMPLE_MS,
  MAX_EXAMPLE_LOAD_SCALE,
  SLOW_EXAMPLE_MS,
  slowExampleBudgetMs,
} from "../example-speed.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("CPU-gated browser example speed budget", () => {
  it.prop(
    "gates on process CPU time under host contention while enforcing the hard wall-clock hang cap",
    {
      cpuMs: int(1, SLOW_EXAMPLE_MS),
      excessWallMs: int(1, 20_000),
      wallUnderCapMs: int(SLOW_EXAMPLE_MS + 1, HARD_WALL_EXAMPLE_MS),
    },
    ({ cpuMs, excessWallMs, wallUnderCapMs }) => {
      // Fast CPU under heavy host load stays within SLOW_EXAMPLE_MS
      const underLoad = effectiveExampleMs(wallUnderCapMs, cpuMs);
      expect(underLoad).toBe(cpuMs);
      expect(underLoad).toBeLessThanOrEqual(SLOW_EXAMPLE_MS);

      // Genuinely slow CPU still exceeds SLOW_EXAMPLE_MS
      const slowCpu = SLOW_EXAMPLE_MS + cpuMs;
      expect(effectiveExampleMs(slowCpu + 50, slowCpu)).toBe(slowCpu);
      expect(effectiveExampleMs(slowCpu + 50, slowCpu)).toBeGreaterThan(
        SLOW_EXAMPLE_MS
      );

      // Wall time past HARD_WALL_EXAMPLE_MS always fails even when CPU is idle
      const hungWall = HARD_WALL_EXAMPLE_MS + excessWallMs;
      expect(effectiveExampleMs(hungWall, cpuMs)).toBe(hungWall);
      expect(effectiveExampleMs(hungWall, cpuMs)).toBeGreaterThan(
        SLOW_EXAMPLE_MS
      );

      // Non-positive CPU measurement falls back to wall time
      expect(effectiveExampleMs(wallUnderCapMs, 0)).toBe(wallUnderCapMs);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "slowExampleBudgetMs stays exact at SLOW_EXAMPLE_MS on idle hosts and scales monotonically up to MAX_EXAMPLE_LOAD_SCALE under load",
    {
      cpuCount: int(1, 32),
      deltaLoad: int(1, 32),
      load1m: int(0, 64),
    },
    ({ cpuCount, deltaLoad, load1m }) => {
      const budget = slowExampleBudgetMs(load1m, cpuCount);
      const higherBudget = slowExampleBudgetMs(load1m + deltaLoad, cpuCount);
      expect(budget).toBeGreaterThanOrEqual(SLOW_EXAMPLE_MS);
      expect(budget).toBeLessThanOrEqual(
        SLOW_EXAMPLE_MS * MAX_EXAMPLE_LOAD_SCALE
      );
      expect(higherBudget).toBeGreaterThanOrEqual(budget);
      if (load1m <= cpuCount) {
        expect(budget).toBe(SLOW_EXAMPLE_MS);
      }
    },
    { arbitrary: { runs: 50 } }
  );
});
