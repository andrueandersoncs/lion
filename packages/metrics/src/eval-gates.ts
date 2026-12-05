// Generated from specs/metrics/eval-gates.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Content-addressed evaluation comparability key (evalKey), evaluator sanity & row-independence invariance gate (checkEvaluatorSanity), and parent-lineage basedOn experiment diff (computeBasedOnDiff).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { canonicalJson } from "@lionlang/core/logic/envelope";
import { invalidateYardstickOnDrift, type NoiseResolvedKendallOptions, type PooledNoiseEstimate, type YardstickFidelityRecord, type YardstickObservation } from "./yardstick-fidelity.ts";

export { canonicalJson } from "@lionlang/core/logic/envelope";

export interface EvalKeyConfig {
  readonly dropped?: readonly string[];
  readonly evaluator: unknown;
  readonly heldOut?: readonly string[];
  readonly metric: string;
  readonly seed?: number | string;
  readonly split?: unknown;
  readonly suite: string;
  readonly version?: string;
}

export interface EvaluatorBatch<T> {
  readonly evaluate: (items: readonly T[]) => readonly number[];
  readonly score: (predictions: readonly number[], items: readonly T[]) => number;
}

export interface EvaluatorSanityOptions {
  readonly constantPrediction?: number;
  readonly greaterIsBetter?: boolean;
  readonly maxLatencyMs?: number;
  readonly perfectPredictions?: readonly number[];
  readonly sampleCap?: number;
  readonly tolerance?: number;
}

export interface EvaluatorSanityResult {
  readonly constantScore: number;
  readonly elapsedMs: number;
  readonly invarianceChecked: boolean;
  readonly maxInvarianceDelta: number;
  readonly ok: boolean;
  readonly perfectScore: number;
  readonly problems: readonly string[];
  readonly sampledCount: number;
}

export interface ExperimentSnapshot {
  readonly basedOn?: string;
  readonly code: string;
  readonly id: string;
}

export interface BasedOnDiff {
  readonly added: readonly string[];
  readonly baseId: string | null;
  readonly basedOn: string | null;
  readonly experimentId: string;
  readonly removed: readonly string[];
  readonly resolution: "baseline" | "closest-ancestor" | "parent";
  readonly unchangedCount: number;
}

export const EVAL_VERSION = "1";

export const DEFAULT_INVARIANCE_SAMPLE_CAP = 2000;

/** Content-addressed SHA-256 comparability key over suite, evaluator definition, metric, split/seed, dropped/held-out items, and EVAL_VERSION. */
export const evalKey = (config: EvalKeyConfig): string => {
  const payload = { "dropped": (Array.from((config.dropped ?? []))).sort(), "evaluator": config.evaluator, "heldOut": (Array.from((config.heldOut ?? []))).sort(), "metric": config.metric, "seed": (config.seed ?? null), "split": (config.split ?? null), "suite": config.suite, "version": (config.version ?? EVAL_VERSION) };
  return ((createHash("sha256")).update(canonicalJson(payload))).digest("hex");
};

const checkBatchInvariance = <T>(evaluate: (items: readonly T[]) => readonly number[], sampled: readonly T[], tolerance: number, problems: string[]): { readonly checked: boolean; readonly maxDelta: number } => {
  if (sampled.length < 2) {
    return { "checked": false, "maxDelta": 0 };
  }
  const mid = Math.floor((sampled.length / 2));
  const whole = evaluate(sampled);
  const firstHalf = evaluate(sampled.slice(0, mid));
  const secondHalf = evaluate(sampled.slice(mid));
  const combined = firstHalf.concat(secondHalf);
  if (whole.length !== combined.length) {
    {
      problems.push("Row-independence invariance failed: output length differs between whole batch and split halves.");
      return { "checked": true, "maxDelta": Number.POSITIVE_INFINITY };
    }
  }
  let maxDelta = 0;
  for (let i = 0; i < whole.length; i += 1) {
    const w = whole[i] ?? 0;
    const c = combined[i] ?? 0;
    const delta = Math.abs((w - c));
    if (!(Number.isFinite(delta)) || (delta > maxDelta)) {
      maxDelta = delta;
    }
  }
  if (!(Number.isFinite(maxDelta)) || (maxDelta > tolerance)) {
    problems.push(`Row-independence invariance failed: whole-vs-halves max delta ${maxDelta} exceeds tolerance ${tolerance}.`);
  }
  return { "checked": true, maxDelta };
};

/** Pre-run evaluator sanity gate: checks finite scores, perfect-beats-constant respecting direction, latency cap, and capped whole-vs-halves row-independence invariance. */
export const checkEvaluatorSanity = <T>(evaluator: EvaluatorBatch<T>, items: readonly T[], options: EvaluatorSanityOptions = {}): EvaluatorSanityResult => {
  const problems = [] as string[];
  const greaterIsBetter = options.greaterIsBetter ?? true;
  const cap = Math.min(DEFAULT_INVARIANCE_SAMPLE_CAP, Math.max(1, Math.floor((options.sampleCap ?? DEFAULT_INVARIANCE_SAMPLE_CAP))));
  const sampled = items.slice(0, cap);
  const tolerance = options.tolerance ?? 1e-9;
  const startedAt = Date.now();
  const perfectPreds = options.perfectPredictions ?? evaluator.evaluate(sampled);
  const constantVal = options.constantPrediction ?? 0;
  const constantPreds = sampled.map(((_x) => constantVal));
  const perfectScore = evaluator.score(perfectPreds, sampled);
  const constantScore = evaluator.score(constantPreds, sampled);
  const invariance = checkBatchInvariance(evaluator.evaluate, sampled, tolerance, problems);
  const elapsedMs = Math.max(0, (Date.now() - startedAt));
  if (!(Number.isFinite(perfectScore))) {
    problems.push("Evaluator sanity failed: perfectScore is not finite.");
  }
  if (!(Number.isFinite(constantScore))) {
    problems.push("Evaluator sanity failed: constantScore is not finite.");
  }
  const beatsConstant = greaterIsBetter ? (perfectScore > constantScore) : (perfectScore < constantScore);
  if (!(beatsConstant)) {
    problems.push(`Evaluator sanity failed: perfectScore (${perfectScore}) does not beat constantScore (${constantScore}) with greaterIsBetter=${greaterIsBetter}.`);
  }
  if ((options.maxLatencyMs !== undefined) && (elapsedMs > options.maxLatencyMs)) {
    problems.push(`Evaluator latency ${elapsedMs}ms exceeds cap ${options.maxLatencyMs}ms.`);
  }
  return { constantScore, elapsedMs, "invarianceChecked": invariance.checked, "maxInvarianceDelta": invariance.maxDelta, "ok": (problems.length === 0), perfectScore, problems, "sampledCount": sampled.length };
};

const lineOverlapScore = (aLines: readonly string[], bLines: readonly string[]): number => {
  const bSet = new Set(bLines);
  let hits = 0;
  for (const line of aLines) {
    if (bSet.has(line)) {
      hits += 1;
    }
  }
  return hits;
};

const resolveBasedOnAncestor = (experiment: ExperimentSnapshot, ancestors: readonly ExperimentSnapshot[]): { readonly base: ExperimentSnapshot | undefined; readonly resolution: "baseline" | "closest-ancestor" | "parent" } => {
  if (experiment.basedOn !== undefined) {
    {
      const explicitParent = ancestors.find(((a) => a.id === experiment.basedOn));
      if (explicitParent !== undefined) {
        return { "base": explicitParent, "resolution": ("parent" as const) };
      }
    }
  }
  if (ancestors.length === 0) {
    return { "base": undefined, "resolution": ("baseline" as const) };
  }
  const expLines = experiment.code.split("\n");
  let best: ExperimentSnapshot | undefined = ancestors[0];
  let bestScore = -1;
  for (const cand of ancestors) {
    if (cand.id === experiment.id) {
      continue;
    }
    const score = lineOverlapScore(expLines, cand.code.split("\n"));
    if (score > bestScore) {
      {
        bestScore = score;
        best = cand;
      }
    }
  }
  return { "base": best, "resolution": (best === undefined ? ("baseline" as const) : ("closest-ancestor" as const)) };
};

/** Computes a line-level diff for an experiment against its recorded basedOn parent or closest ancestor rather than an unrelated baseline. */
export const computeBasedOnDiff = (experiment: ExperimentSnapshot, ancestors: readonly ExperimentSnapshot[]): BasedOnDiff => {
  const resolved = resolveBasedOnAncestor(experiment, ancestors);
  const base = resolved.base;
  const expLines = experiment.code.split("\n");
  if (base === undefined) {
    return { "added": expLines, "baseId": null, "basedOn": (experiment.basedOn ?? null), "experimentId": experiment.id, "removed": [], "resolution": resolved.resolution, "unchangedCount": 0 };
  }
  const baseLines = base.code.split("\n");
  const baseSet = new Set(baseLines);
  const expSet = new Set(expLines);
  const added = expLines.filter(((line) => !(baseSet.has(line))));
  const removed = baseLines.filter(((line) => !(expSet.has(line))));
  const unchangedCount = (expLines.filter(((line) => baseSet.has(line)))).length;
  return { added, "baseId": base.id, "basedOn": (experiment.basedOn ?? base.id), "experimentId": experiment.id, removed, "resolution": resolved.resolution, unchangedCount };
};

/** Continuous post-true-eval yardstick drift invalidation gate using pooled log-residual noise sigmaHat and noise-resolved Kendall-tau. */
export const invalidateYardstick = (record: YardstickFidelityRecord, newObservation: YardstickObservation, noiseEstimate: PooledNoiseEstimate, options: NoiseResolvedKendallOptions = {}): YardstickFidelityRecord =>
  invalidateYardstickOnDrift(record, newObservation, noiseEstimate, options);
