// Generated from specs/metrics/evolution-search.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Island-based evolutionary program search over Lion candidate ASTs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import type { ExecutionLimits, ExecutionMetrics } from "@lionlang/core/evaluation/sandbox";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { screenCandidateWithSandboxedYardstick, type YardstickTargetSpec } from "./yardstick-codiscovery.ts";

export interface EvolutionExample {
  readonly bindings: Readonly<Record<string, unknown>>;
  readonly expected: unknown;
}

export interface EvolutionYardstickConfig {
  readonly budgetTrueEvalEquivalents?: number;
  readonly examples: readonly EvolutionExample[];
  readonly maxLoss: number;
  readonly spec: YardstickTargetSpec;
}

export interface EvolutionScoreWeights {
  readonly errorWeight?: number;
  readonly nodeWeight?: number;
  readonly stepWeight?: number;
  readonly uniqueOpWeight?: number;
}

export interface EvaluatedCandidate {
  readonly ast: unknown;
  readonly astKey: string;
  readonly astNodes: number;
  readonly errorPerExample: readonly number[];
  readonly predictions: readonly unknown[];
  readonly score: number;
  readonly solvedAll: boolean;
  readonly totalError: number;
  readonly totalSteps: number;
  readonly uniqueOps: number;
}

export interface IslandEvolutionOptions {
  readonly earlyStopRounds?: number;
  readonly examples: readonly EvolutionExample[];
  readonly limits?: ExecutionLimits;
  readonly loss?: (predicted: unknown, expected: unknown) => number;
  readonly maxRounds?: number;
  readonly mutators: readonly AstMutator[];
  readonly seed?: number;
  readonly seeds: readonly unknown[];
  readonly weights?: EvolutionScoreWeights;
  readonly yardstick?: EvolutionYardstickConfig;
}

export interface IslandEvolutionResult {
  readonly best: EvaluatedCandidate | null;
  readonly evaluatedCount: number;
  readonly population: readonly EvaluatedCandidate[];
  readonly roundsRun: number;
  readonly timedOutOrFailedCount: number;
}

interface EvolutionState {
  readonly population: EvaluatedCandidate[];
  readonly seen: Set<string>;
  timedOutOrFailedCount: number;
}

export type AstMutator = (
  parent: EvaluatedCandidate,
  examples: readonly EvolutionExample[],
  rng: () => number
) => readonly unknown[];

const PRNG_MODULUS = 4_294_967_296;

const createPrng = (seed: number): (() => number) => {
  let state = (Math.abs(Math.trunc(seed)) % PRNG_MODULUS) || 1;
  return () => {
  state = ((1_664_525 * state) + 1_013_904_223) % PRNG_MODULUS;
  return state / PRNG_MODULUS;
};
};

export const measureAstComplexity = (ast: unknown): { readonly astNodes: number; readonly uniqueOps: number } => {
  const ops = new Set<string>();
  const walk = (node: unknown) => {
  if (Array.isArray(node)) {
    {
      if ((node.length > 0) && ((typeof node[0]) === "string")) {
        {
          ops.add(node[0]);
        }
      }
      let sum = 1;
      for (const child of node) {
        {
          sum += walk(child);
        }
      }
      return sum;
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    {
      let sum = 1;
      for (const value of Object.values(node)) {
        {
          sum += walk(value);
        }
      }
      return sum;
    }
  }
  return 1;
};
  return { "astNodes": walk(ast), "uniqueOps": ops.size };
};

export const levinScore = (params: {
    readonly astNodes: number;
    readonly totalError: number;
    readonly totalSteps: number;
    readonly uniqueOps: number;
  }, weights: EvolutionScoreWeights = {  }): number => {
  const errorWeight = weights.errorWeight ?? 25;
  const nodeWeight = weights.nodeWeight ?? 1;
  const uniqueOpWeight = weights.uniqueOpWeight ?? 1.5;
  const stepWeight = weights.stepWeight ?? 1;
  return (((errorWeight * params.totalError) + (nodeWeight * params.astNodes)) + (uniqueOpWeight * params.uniqueOps)) + (stepWeight * Math.log2((Math.max(0, params.totalSteps) + 1)));
};

const defaultLoss = (predicted: unknown, expected: unknown): number => {
  if (((typeof predicted) === "number") && ((typeof expected) === "number")) {
    {
      return Math.abs((predicted - expected));
    }
  }
  return JSON.stringify(predicted) === JSON.stringify(expected) ? 0 : 1;
};

const pickBestForExample = (population: readonly EvaluatedCandidate[], exampleIndex: number): EvaluatedCandidate | undefined => {
  let bestForExample: EvaluatedCandidate | undefined;
  let bestPairScore = Number.POSITIVE_INFINITY;
  for (const cand of population) {
    {
      const exErr = cand.errorPerExample[exampleIndex] ?? Number.POSITIVE_INFINITY;
      const pairScore = ((exErr * 25) + cand.astNodes) + (0.1 * cand.totalError);
      if (pairScore < bestPairScore) {
        {
          bestPairScore = pairScore;
          bestForExample = cand;
        }
      }
    }
  }
  return bestForExample;
};

const selectIslandParents = (population: readonly EvaluatedCandidate[], exampleCount: number): readonly EvaluatedCandidate[] => {
  if (population.length === 0) {
    {
      return [];
    }
  }
  const chosen = new Map<string, EvaluatedCandidate>();
  const byOverall = ([...(population)]).sort(((a, b) => (a.score - b.score) || a.astKey.localeCompare(b.astKey)));
  const bestOverall = byOverall[0];
  if (bestOverall !== undefined) {
    {
      chosen.set(bestOverall.astKey, bestOverall);
    }
  }
  for (let i = 0; i < exampleCount; i += 1) {
    {
      const elite = pickBestForExample(population, i);
      if (elite !== undefined) {
        {
          chosen.set(elite.astKey, elite);
        }
      }
    }
  }
  return [...(chosen.values())];
};

const evaluateCandidateAst = (params: {
  readonly ast: unknown;
  readonly examples: readonly EvolutionExample[];
  readonly limits: ExecutionLimits;
  readonly lossFn: (predicted: unknown, expected: unknown) => number;
  readonly weights: EvolutionScoreWeights | undefined;
  readonly yardstick?: EvolutionYardstickConfig | undefined;
}): Effect.Effect<
  | { readonly ok: true; readonly candidate: EvaluatedCandidate }
  | { readonly ok: false },
  never
> =>
  Effect.gen(function* () {
  const astKey = JSON.stringify(params.ast) ?? "undefined";
  const predictions = [] as unknown[];
  const errorPerExample = [] as number[];
  let totalError = 0;
  let totalSteps = 0;
  if (params.yardstick !== undefined) {
    {
      const yDecision = yield* screenCandidateWithSandboxedYardstick({ "ast": params.ast, "budgetTrueEvalEquivalents": params.yardstick.budgetTrueEvalEquivalents, "fullExamples": [], "limits": params.limits, "lossFn": params.lossFn, "maxYardstickLoss": params.yardstick.maxLoss, "spec": params.yardstick.spec, "yardstickExamples": params.yardstick.examples });
      if ((yDecision.reason === "sandbox_policy_violation") || (yDecision.reason === "yardstick_execution_failed") || (yDecision.reason === "pruned_by_validated_yardstick")) {
        {
          return { "ok": (false as const) };
        }
      }
    }
  }
  for (const ex of params.examples) {
    {
      let capturedMetrics: ExecutionMetrics | undefined;
      const env = { ...(safeStdlib), ...(ex.bindings) };
      const outcome = yield* Effect.exit(run(params.ast, env, { "limits": params.limits, "onMetrics": ((m) => {
  capturedMetrics = m;
}) }));
      if (outcome._tag === "Failure") {
        {
          return { "ok": (false as const) };
        }
      }
      const pred = outcome.value;
      predictions.push(pred);
      const err = params.lossFn(pred, ex.expected);
      errorPerExample.push(err);
      totalError += err;
      totalSteps += (capturedMetrics?.steps ?? 1);
    }
  }
  const __d1 = measureAstComplexity(params.ast);
  const astNodes = __d1.astNodes;
  const uniqueOps = __d1.uniqueOps;
  const score = levinScore({ astNodes, totalError, totalSteps, uniqueOps }, params.weights);
  return { "candidate": { "ast": params.ast, astKey, astNodes, errorPerExample, predictions, score, "solvedAll": (totalError === 0), totalError, totalSteps, uniqueOps }, "ok": (true as const) };
});

const collectRoundProposals = (parents: readonly EvaluatedCandidate[], mutators: readonly AstMutator[], examples: readonly EvolutionExample[], rng: () => number): readonly unknown[] => {
  const proposals = [] as unknown[];
  for (const parent of parents) {
    {
      for (const mutator of mutators) {
        {
          proposals.push(...(mutator(parent, examples, rng)));
        }
      }
    }
  }
  return proposals;
};

const evaluateAstBatch = (asts: readonly unknown[], state: EvolutionState, evalOpts: {
    readonly examples: readonly EvolutionExample[];
    readonly limits: ExecutionLimits;
    readonly lossFn: (predicted: unknown, expected: unknown) => number;
    readonly weights: EvolutionScoreWeights | undefined;
    readonly yardstick?: EvolutionYardstickConfig | undefined;
  }): Effect.Effect<void, never> =>
  Effect.gen(function* () {
  for (const ast of asts) {
    {
      const astKey = JSON.stringify(ast) ?? "undefined";
      if (state.seen.has(astKey)) {
        {
          continue;
        }
      }
      state.seen.add(astKey);
      const res = yield* evaluateCandidateAst({ ast, ...(evalOpts) });
      if (!(res.ok)) {
        {
          state.timedOutOrFailedCount = state.timedOutOrFailedCount + 1;
          continue;
        }
      }
      state.population.push(res.candidate);
    }
  }
});

const bestPopulationScore = (population: readonly EvaluatedCandidate[]): number =>
  population.length > 0 ? Math.min(...(population.map(((p) => p.score)))) : Number.POSITIVE_INFINITY;

export const runIslandEvolution = (options: IslandEvolutionOptions): Effect.Effect<IslandEvolutionResult, never> =>
  Effect.gen(function* () {
  const rng = createPrng((options.seed ?? 42));
  const maxRounds = options.maxRounds ?? 8;
  const earlyStopRounds = options.earlyStopRounds ?? 2;
  const evalOpts = { "examples": options.examples, "limits": (options.limits ?? { "maxDurationMs": 50, "maxSteps": 500 }), "lossFn": (options.loss ?? defaultLoss), "weights": options.weights, "yardstick": options.yardstick };
  const state: EvolutionState = { "population": [], "seen": new Set<string>(), "timedOutOrFailedCount": 0 };
  yield* evaluateAstBatch(options.seeds, state, evalOpts);
  let bestScoreSoFar = bestPopulationScore(state.population);
  let staleRounds = 0;
  let roundsRun = 0;
  for (let round = 0; round < maxRounds; round += 1) {
    {
      const parents = selectIslandParents(state.population, options.examples.length);
      if (parents.length === 0) {
        {
          break;
        }
      }
      roundsRun += 1;
      const proposals = collectRoundProposals(parents, options.mutators, options.examples, rng);
      yield* evaluateAstBatch(proposals, state, evalOpts);
      const currentBest = bestPopulationScore(state.population);
      const improved = currentBest < (bestScoreSoFar - 1e-9);
      bestScoreSoFar = improved ? currentBest : bestScoreSoFar;
      staleRounds = improved ? 0 : (staleRounds + 1);
      if (staleRounds >= earlyStopRounds) {
        {
          break;
        }
      }
    }
  }
  state.population.sort(((a, b) => ((Number(b.solvedAll) - Number(a.solvedAll)) || (a.score - b.score)) || a.astKey.localeCompare(b.astKey)));
  return { "best": (state.population[0] ?? null), "evaluatedCount": state.population.length, "population": state.population, roundsRun, "timedOutOrFailedCount": state.timedOutOrFailedCount };
});
