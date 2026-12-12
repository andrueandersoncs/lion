// Generated from specs/metrics/cli-surface-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for measuring and ratcheting Lion's CLI flag, environment-variable knob, and configuration-file surface area.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] computeSurfaceTotal is always non-negative and exact on non-negative inputs (proved: true, proof/valid?: true)
 * - [prove] isSurfaceWithinCeiling is fail-closed on non-positive ceilings and over-budget totals (proved: true, proof/valid?: true)
 * - [prove] isStandardRuntimeEnv distinguishes OS runtime vars from Lion config knobs (proved: true, proof/valid?: true)
 */

/** Returns true for standard OS/shell/runtime environment variables that are not Lion configuration knobs. */
export const isStandardRuntimeEnv = (name: string): boolean => {
  const k = (name).trim();
  return (k === "PATH") || (k === "HOME") || (k === "USER") || (k === "TMPDIR") || (k === "TERM") || (k === "LANG") || (k === "TZ") || (k === "SHELL") || (k === "PWD") || (k === "LOGNAME") || (k === "NODE_ENV") || (k === "CI") || (k === "NO_COLOR") || (k === "FORCE_COLOR");
};

/** Clamps negative counts to 0. */
const clampNonNegative = (n: number): number =>
  n < 0 ? 0 : n;

/** Computes total configuration surface area as cliFlagCount + envKnobCount + configFileCount (each clamped >= 0). */
export const computeSurfaceTotal = (cliFlagCount: number, envKnobCount: number, configFileCount: number): number =>
  clampNonNegative(cliFlagCount) + (clampNonNegative(envKnobCount) + clampNonNegative(configFileCount));

/** Fail-closed ratchet check: returns true iff ceiling > 0 and 0 <= total <= ceiling. */
export const isSurfaceWithinCeiling = (total: number, ceiling: number): boolean =>
  (ceiling > 0) && (total >= 0) && (total <= ceiling);
