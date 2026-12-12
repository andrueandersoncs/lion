import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { measureCliAndConfigSurface } from "../../surface.ts";
import {
  computeSurfaceTotal,
  isStandardRuntimeEnv,
  isSurfaceWithinCeiling,
} from "../cli-surface-kernel.ts";

describe("CLI and configuration surface metric", () => {
  it.prop(
    "computeSurfaceTotal and isSurfaceWithinCeiling satisfy exact non-negative sum and fail-closed ceiling bounds",
    {
      ceiling: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 500, minimum: -10 }))
      ),
      cliFlags: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 200, minimum: -5 }))
      ),
      configFiles: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: -5 }))
      ),
      envKnobs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: -5 }))
      ),
    },
    ({ ceiling, cliFlags, configFiles, envKnobs }) => {
      const expectedTotal =
        Math.max(0, cliFlags) +
        Math.max(0, envKnobs) +
        Math.max(0, configFiles);
      const total = computeSurfaceTotal(cliFlags, envKnobs, configFiles);
      expect(total).toBe(expectedTotal);
      expect(isSurfaceWithinCeiling(total, ceiling)).toBe(
        ceiling > 0 && total >= 0 && total <= ceiling
      );
    }
  );

  it("isStandardRuntimeEnv excludes OS vars and preserves Lion config knobs", () => {
    expect(isStandardRuntimeEnv("PATH")).toBe(true);
    expect(isStandardRuntimeEnv("HOME")).toBe(true);
    expect(isStandardRuntimeEnv("LION_AUDIT_MODEL")).toBe(false);
    expect(isStandardRuntimeEnv("LION_CLI")).toBe(false);
  });

  it("measureCliAndConfigSurface computes exact repo totals without subprocess git flag noise", () => {
    const m = measureCliAndConfigSurface();
    expect(m.total).toBe(m.cliFlagCount + m.envKnobCount + m.configFileCount);
    expect(m.total).toBeLessThanOrEqual(33);
    expect(m.withinDefaultCeiling).toBe(true);
    const allFlags = m.cliEntries.flatMap((e) => e.flags);
    expect(allFlags).not.toContain("--exclude-standard");
    expect(allFlags).not.toContain("--git-common-dir");
  });
});
