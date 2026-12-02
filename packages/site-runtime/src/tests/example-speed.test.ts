import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  effectiveExampleMs,
  HARD_WALL_EXAMPLE_MS,
  SLOW_EXAMPLE_MS,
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
});
