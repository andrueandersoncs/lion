/**
 * Evaluation, JSON I/O, wire serialization, incomplete hole execution, sandbox limits, and profiling.
 */

export { evaluate, run, runWithMetrics, watch } from "./evaluate.ts";
export * from "./hole-kernel.ts";
export * from "./incomplete.ts";
export { metaEval } from "./meta-eval.ts";
export type { DatabasePlan } from "./profile.ts";
export { profileRun } from "./profile.ts";
export { readJson, writeJson } from "./reading.ts";
export type {
  DatabasePermissions,
  ExecutionLimits,
  ExecutionMetrics,
} from "./sandbox.ts";
export { countBaseFacts, ExecutionMeter } from "./sandbox.ts";
export { call } from "./special-forms/function.ts";
export {
  decodeWire,
  decodeWireDag,
  encodeWire,
  encodeWireDag,
  parseWire,
  parseWireDag,
  stringifyWire,
  stringifyWireDag,
} from "./wire.ts";
