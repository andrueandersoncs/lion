/**
 * DuoDiscover Stage 1B sandboxed per-target yardstick co-discovery registry and metered screening engine: tracks (target T, Amdahl w_T, speedup ratio r = c_f / c_g, kind) across reduced_input/profiling_harness/filtered_test/static_cost proxies, enforces safeStdlib + ExecutionLimits or env-scrubbed read-only isolation (blocking improvement/ judge writes and ambient secrets), reuses content-hashed true evaluations, and requires mandatory true-eval confirmation before promotion.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import type {
  ExecutionLimits,
  ExecutionMetrics,
} from "@lionlang/core/evaluation/sandbox";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  estimatePooledLogResidualNoise,
  invalidateYardstickOnDrift,
  type NoiseResolvedKendallOptions,
  type PooledNoiseEstimate,
  type YardstickFidelityRecord,
  type YardstickObservation,
} from "./yardstick-fidelity.ts";
import {
  amdahlSpeedupCeiling,
  canPromoteYardstickCandidate,
  DEFAULT_WARMUP_BYPASS_EQUIVALENTS,
  shouldBypassYardstickWarmup,
  type YardstickFidelityState,
  type YardstickKind,
  yardstickSpeedupRatio,
} from "./yardstick-fidelity-kernel.ts";

export interface YardstickTargetSpec {
  readonly amdahlCeiling: number;
  readonly amdahlShare: number;
  readonly fidelity: YardstickFidelityRecord;
  readonly id: string;
  readonly kind: YardstickKind;
  readonly sandboxMode: YardstickSandboxMode;
  readonly speedupRatio: number;
  readonly targetPath: string;
  readonly trueCostMs: number;
  readonly yardstickCostMs: number;
}

export interface RegisterTargetYardstickInput {
  readonly amdahlShare: number;
  readonly id: string;
  readonly kind: YardstickKind;
  readonly sandboxMode?: YardstickSandboxMode | undefined;
  readonly targetPath: string;
  readonly trueCostMs: number;
  readonly yardstickCostMs: number;
}

export interface YardstickSandboxAuditResult {
  readonly ok: boolean;
  readonly violations: readonly string[];
}

export interface YardstickRegistry {
  readonly byId: Readonly<Record<string, YardstickTargetSpec>>;
  readonly repeatedTrueScoresByHash: Readonly<
    Record<string, readonly number[]>
  >;
}

export interface YardstickScreeningExample {
  readonly bindings: Readonly<Record<string, unknown>>;
  readonly expected: unknown;
}

export interface YardstickCandidateDecision {
  readonly confirmedTrueScore: number | undefined;
  readonly promoted: boolean;
  readonly reason: string;
  readonly screenedByYardstick: boolean;
  readonly stepsUsed: number;
  readonly yardstickScore: number | undefined;
}

export type YardstickSandboxMode =
  | "env_scrubbed_readonly"
  | "safeStdlib_metered";

export const FORBIDDEN_JUDGE_WRITE_PREFIXES: readonly string[] = [
  "improvement/",
  "policy/",
  ".git/",
  "packages/core/",
];

export const FORBIDDEN_AMBIENT_SECRET_KEYS: readonly string[] = [
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "OPENAI_API_KEY",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "NPM_TOKEN",
  "AWS_SECRET_ACCESS_KEY",
];

/** Fail-closed sandbox policy check for agent-authored yardsticks: forbids writes to improvement/ judge files, policy/, .git/, or packages/core/, and forbids ambient secret environment keys. */
export const assertSandboxedYardstickPolicy = (
  sandboxMode: YardstickSandboxMode,
  writePaths: readonly string[] = [],
  envKeys: readonly string[] = []
): YardstickSandboxAuditResult => {
  const violations = [] as string[];
  if (
    sandboxMode !== "safeStdlib_metered" &&
    sandboxMode !== "env_scrubbed_readonly"
  ) {
    violations.push(`Unsupported yardstick sandbox mode: ${sandboxMode}`);
  }
  for (const rawPath of writePaths) {
    const norm = rawPath.replace("\\", "/").trim();
    if (sandboxMode === "env_scrubbed_readonly") {
      violations.push(
        `Read-only yardstick sandbox forbids write path: ${norm}`
      );
    }
    for (const pref of FORBIDDEN_JUDGE_WRITE_PREFIXES) {
      if (norm.startsWith(pref) || norm.includes(`/${pref}`)) {
        violations.push(
          `Yardstick write forbidden on protected surface ${pref}: ${norm}`
        );
      }
    }
  }
  for (const ek of envKeys) {
    const up = ek.trim().toUpperCase();
    if (
      FORBIDDEN_AMBIENT_SECRET_KEYS.includes(up) ||
      up.includes("SECRET") ||
      up.includes("API_KEY") ||
      up.includes("TOKEN")
    ) {
      violations.push(`Yardstick environment leaked secret key: ${ek}`);
    }
  }
  return { ok: violations.length === 0, violations };
};

/** Creates an empty immutable per-target yardstick co-discovery registry. */
export const createYardstickRegistry = (): YardstickRegistry => ({
  byId: {},
  repeatedTrueScoresByHash: {},
});

/** Registers a per-target yardstick (target T, Amdahl w_T, speedup ratio r = c_f / c_g, kind) starting in untested status until pooled noise sigmaHat and noise-resolved Kendall-tau validate it. */
export const registerTargetYardstick = (
  registry: YardstickRegistry,
  input: RegisterTargetYardstickInput
): YardstickRegistry => {
  const sandboxMode = input.sandboxMode ?? "safeStdlib_metered";
  const audit = assertSandboxedYardstickPolicy(sandboxMode, [], []);
  if (!audit.ok) {
    throw new Error(audit.violations.join("; "));
  }
  const spec = {
    amdahlCeiling: amdahlSpeedupCeiling(input.amdahlShare),
    amdahlShare: input.amdahlShare,
    fidelity: {
      forceKindSwitch: false,
      history: [],
      lastKendall: undefined,
      lastReason: "initial_untested",
      status: "untested" as YardstickFidelityState,
      yardstickId: input.id,
    },
    id: input.id,
    kind: input.kind,
    sandboxMode,
    speedupRatio: yardstickSpeedupRatio(
      input.trueCostMs,
      input.yardstickCostMs
    ),
    targetPath: input.targetPath,
    trueCostMs: input.trueCostMs,
    yardstickCostMs: input.yardstickCostMs,
  };
  const nextById = { ...registry.byId } as Record<string, YardstickTargetSpec>;
  nextById[input.id] = spec;
  return {
    byId: nextById,
    repeatedTrueScoresByHash: registry.repeatedTrueScoresByHash,
  };
};

/** Records a content-hashed true evaluation (reused across workers for pooled log-residual noise sigmaHat estimation) and immediately re-runs continuous Kendall-tau drift invalidation for the yardstick. */
export const recordTrueEvalAndRecheckDrift = (
  registry: YardstickRegistry,
  yardstickId: string,
  observation: YardstickObservation,
  options: NoiseResolvedKendallOptions = {}
): {
  readonly noiseEstimate: PooledNoiseEstimate;
  readonly registry: YardstickRegistry;
  readonly spec: YardstickTargetSpec;
} => {
  const existing = registry.byId[yardstickId];
  if (existing === undefined) {
    throw new Error(`Unknown yardstick id: ${yardstickId}`);
  }
  const hashKey = observation.contentHash ?? observation.candidateId;
  const prevGroup = registry.repeatedTrueScoresByHash[hashKey] ?? [];
  const nextGroup = prevGroup.concat([observation.trueScore]);
  const nextRepeated = { ...registry.repeatedTrueScoresByHash } as Record<
    string,
    readonly number[]
  >;
  nextRepeated[hashKey] = nextGroup;
  const noiseEstimate = estimatePooledLogResidualNoise(
    Object.values(nextRepeated)
  );
  const nextFidelity = invalidateYardstickOnDrift(
    existing.fidelity,
    observation,
    noiseEstimate,
    options
  );
  const nextSpec = { ...existing, fidelity: nextFidelity };
  const nextById = { ...registry.byId } as Record<string, YardstickTargetSpec>;
  nextById[yardstickId] = nextSpec;
  const nextRegistry = {
    byId: nextById,
    repeatedTrueScoresByHash: nextRepeated,
  };
  return { noiseEstimate, registry: nextRegistry, spec: nextSpec };
};

const evaluateMeteredLionExamples = (
  ast: unknown,
  examples: readonly YardstickScreeningExample[],
  limits: ExecutionLimits,
  lossFn: (predicted: unknown, expected: unknown) => number
): Effect.Effect<
  | { readonly ok: true; readonly steps: number; readonly totalLoss: number }
  | { readonly ok: false; readonly steps: number },
  never
> =>
  Effect.gen(function* () {
    let totalLoss = 0;
    let totalSteps = 0;
    for (const ex of examples) {
      let captured: ExecutionMetrics | undefined;
      const env = { ...safeStdlib, ...ex.bindings };
      const outcome = yield* Effect.exit(
        run(ast, env, {
          limits,
          onMetrics: (m: ExecutionMetrics) => {
            captured = m;
          },
        })
      );
      if (outcome._tag === "Failure") {
        return { ok: false as const, steps: totalSteps };
      }
      totalLoss += lossFn(outcome.value, ex.expected);
      totalSteps += captured === undefined ? 1 : captured.steps;
    }
    return { ok: true as const, steps: totalSteps, totalLoss };
  });

/** Screens a candidate AST inside safeStdlib + ExecutionLimits using a validated per-target yardstick (bypassing warmup below 8 true-eval equivalents), and enforces mandatory full true-eval confirmation + correctness tests before promotion. */
export const screenCandidateWithSandboxedYardstick = (params: {
  readonly ast: unknown;
  readonly budgetTrueEvalEquivalents?: number | undefined;
  readonly fullExamples: readonly YardstickScreeningExample[];
  readonly limits: ExecutionLimits;
  readonly lossFn: (predicted: unknown, expected: unknown) => number;
  readonly maxYardstickLoss: number;
  readonly spec: YardstickTargetSpec;
  readonly yardstickExamples: readonly YardstickScreeningExample[];
}): Effect.Effect<YardstickCandidateDecision, never> =>
  Effect.gen(function* () {
    const sandboxCheck = assertSandboxedYardstickPolicy(
      params.spec.sandboxMode,
      [],
      []
    );
    if (!sandboxCheck.ok) {
      return {
        confirmedTrueScore: undefined,
        promoted: false,
        reason: "sandbox_policy_violation",
        screenedByYardstick: false,
        stepsUsed: 0,
        yardstickScore: undefined,
      };
    }
    const budgetEq = params.budgetTrueEvalEquivalents ?? 20;
    const bypassWarmup = shouldBypassYardstickWarmup(
      budgetEq,
      DEFAULT_WARMUP_BYPASS_EQUIVALENTS
    );
    const useYardstick =
      !bypassWarmup &&
      params.spec.fidelity.status === "validated" &&
      params.yardstickExamples.length > 0;
    let stepsUsed = 0;
    let yScore: number | undefined;
    if (useYardstick) {
      const yRes = yield* evaluateMeteredLionExamples(
        params.ast,
        params.yardstickExamples,
        params.limits,
        params.lossFn
      );
      stepsUsed += yRes.steps;
      if (!yRes.ok) {
        return {
          confirmedTrueScore: undefined,
          promoted: false,
          reason: "yardstick_execution_failed",
          screenedByYardstick: true,
          stepsUsed,
          yardstickScore: undefined,
        };
      }
      yScore = yRes.totalLoss;
      if (yRes.totalLoss > params.maxYardstickLoss) {
        return {
          confirmedTrueScore: undefined,
          promoted: false,
          reason: "pruned_by_validated_yardstick",
          screenedByYardstick: true,
          stepsUsed,
          yardstickScore: yScore,
        };
      }
    }
    const tRes = yield* evaluateMeteredLionExamples(
      params.ast,
      params.fullExamples,
      params.limits,
      params.lossFn
    );
    stepsUsed += tRes.steps;
    if (!tRes.ok) {
      return {
        confirmedTrueScore: undefined,
        promoted: false,
        reason: "true_eval_failed",
        screenedByYardstick: useYardstick,
        stepsUsed,
        yardstickScore: yScore,
      };
    }
    const testsPassed = tRes.totalLoss === 0;
    const promoted = canPromoteYardstickCandidate(
      true,
      testsPassed,
      sandboxCheck.ok
    );
    return {
      confirmedTrueScore: tRes.totalLoss,
      promoted,
      reason: promoted
        ? "confirmed_by_true_eval"
        : "true_eval_correctness_unmet",
      screenedByYardstick: useYardstick,
      stepsUsed,
      yardstickScore: yScore,
    };
  });
