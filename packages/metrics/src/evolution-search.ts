/**
 * Host-metered execution-guided island-model evolutionary program search over
 * Lion JSON ASTs.
 *
 * Uses Lion's existing host `ExecutionLimits` + `onMetrics` callback (`safeStdlib`)
 * to compute computable Levin Complexity (`astNodes + uniqueOpsPenalty +
 * stepWeight * log2(steps + 1) + errorWeight * totalError`) entirely at the
 * host boundary—never leaking hardware-dependent wall-clock time or evaluator
 * step counts into Lion language semantics.
 */
import { run } from "@lionlang/core/evaluation/evaluate";
import type {
  ExecutionLimits,
  ExecutionMetrics,
} from "@lionlang/core/evaluation/sandbox";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";

export interface EvolutionExample {
  readonly bindings: Readonly<Record<string, unknown>>;
  readonly expected: unknown;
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

export type AstMutator = (
  parent: EvaluatedCandidate,
  examples: readonly EvolutionExample[],
  rng: () => number
) => readonly unknown[];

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
}

export interface IslandEvolutionResult {
  readonly best: EvaluatedCandidate | null;
  readonly evaluatedCount: number;
  readonly population: readonly EvaluatedCandidate[];
  readonly roundsRun: number;
  readonly timedOutOrFailedCount: number;
}

const PRNG_MODULUS = 4_294_967_296;

const createPrng = (seed: number): (() => number) => {
  let state = Math.abs(Math.trunc(seed)) % PRNG_MODULUS || 1;
  return () => {
    state = (1_664_525 * state + 1_013_904_223) % PRNG_MODULUS;
    return state / PRNG_MODULUS;
  };
};

/** Counts total AST nodes and unique call operators in a Lion JSON AST. */
export const measureAstComplexity = (
  ast: unknown
): { readonly astNodes: number; readonly uniqueOps: number } => {
  const ops = new Set<string>();
  const walk = (node: unknown): number => {
    if (Array.isArray(node)) {
      if (node.length > 0 && typeof node[0] === "string") {
        ops.add(node[0]);
      }
      let sum = 1;
      for (const child of node) {
        sum += walk(child);
      }
      return sum;
    }
    if (node !== null && typeof node === "object") {
      let sum = 1;
      for (const value of Object.values(node)) {
        sum += walk(value);
      }
      return sum;
    }
    return 1;
  };
  return { astNodes: walk(ast), uniqueOps: ops.size };
};

/**
 * Computable resource-bounded Levin Complexity objective (lower is better):
 * combines empirical error, static AST simplicity, unique concept reuse, and
 * `log2(steps + 1)` execution cost measured by Lion's host `ExecutionMeter`.
 */
export const levinScore = (
  params: {
    readonly astNodes: number;
    readonly totalError: number;
    readonly totalSteps: number;
    readonly uniqueOps: number;
  },
  weights: EvolutionScoreWeights = {}
): number => {
  const errorWeight = weights.errorWeight ?? 25;
  const nodeWeight = weights.nodeWeight ?? 1;
  const uniqueOpWeight = weights.uniqueOpWeight ?? 1.5;
  const stepWeight = weights.stepWeight ?? 1;
  return (
    errorWeight * params.totalError +
    nodeWeight * params.astNodes +
    uniqueOpWeight * params.uniqueOps +
    stepWeight * Math.log2(Math.max(0, params.totalSteps) + 1)
  );
};

const defaultLoss = (predicted: unknown, expected: unknown): number => {
  if (typeof predicted === "number" && typeof expected === "number") {
    return Math.abs(predicted - expected);
  }
  return JSON.stringify(predicted) === JSON.stringify(expected) ? 0 : 1;
};

const pickBestForExample = (
  population: readonly EvaluatedCandidate[],
  exampleIndex: number
): EvaluatedCandidate | undefined => {
  let bestForExample: EvaluatedCandidate | undefined;
  let bestPairScore = Number.POSITIVE_INFINITY;
  for (const cand of population) {
    const exErr =
      cand.errorPerExample[exampleIndex] ?? Number.POSITIVE_INFINITY;
    const pairScore = exErr * 25 + cand.astNodes + 0.1 * cand.totalError;
    if (pairScore < bestPairScore) {
      bestPairScore = pairScore;
      bestForExample = cand;
    }
  }
  return bestForExample;
};

const selectIslandParents = (
  population: readonly EvaluatedCandidate[],
  exampleCount: number
): readonly EvaluatedCandidate[] => {
  if (population.length === 0) {
    return [];
  }
  const chosen = new Map<string, EvaluatedCandidate>();
  const byOverall = [...population].sort(
    (a, b) => a.score - b.score || a.astKey.localeCompare(b.astKey)
  );
  const bestOverall = byOverall[0];
  if (bestOverall !== undefined) {
    chosen.set(bestOverall.astKey, bestOverall);
  }
  for (let i = 0; i < exampleCount; i += 1) {
    const elite = pickBestForExample(population, i);
    if (elite !== undefined) {
      chosen.set(elite.astKey, elite);
    }
  }
  return [...chosen.values()];
};

const evaluateCandidateAst = (params: {
  readonly ast: unknown;
  readonly examples: readonly EvolutionExample[];
  readonly limits: ExecutionLimits;
  readonly lossFn: (predicted: unknown, expected: unknown) => number;
  readonly weights: EvolutionScoreWeights | undefined;
}): Effect.Effect<
  | { readonly ok: true; readonly candidate: EvaluatedCandidate }
  | { readonly ok: false },
  never
> =>
  Effect.gen(function* () {
    const astKey = JSON.stringify(params.ast) ?? "undefined";
    const predictions: unknown[] = [];
    const errorPerExample: number[] = [];
    let totalError = 0;
    let totalSteps = 0;

    for (const ex of params.examples) {
      let capturedMetrics: ExecutionMetrics | undefined;
      const env = { ...safeStdlib, ...ex.bindings };
      const outcome = yield* Effect.exit(
        run(params.ast, env, {
          limits: params.limits,
          onMetrics: (m) => {
            capturedMetrics = m;
          },
        })
      );
      if (outcome._tag === "Failure") {
        return { ok: false as const };
      }
      const pred = outcome.value;
      predictions.push(pred);
      const err = params.lossFn(pred, ex.expected);
      errorPerExample.push(err);
      totalError += err;
      totalSteps += capturedMetrics?.steps ?? 1;
    }

    const { astNodes, uniqueOps } = measureAstComplexity(params.ast);
    const score = levinScore(
      { astNodes, totalError, totalSteps, uniqueOps },
      params.weights
    );
    return {
      candidate: {
        ast: params.ast,
        astKey,
        astNodes,
        errorPerExample,
        predictions,
        score,
        solvedAll: totalError === 0,
        totalError,
        totalSteps,
        uniqueOps,
      },
      ok: true as const,
    };
  });

const collectRoundProposals = (
  parents: readonly EvaluatedCandidate[],
  mutators: readonly AstMutator[],
  examples: readonly EvolutionExample[],
  rng: () => number
): readonly unknown[] => {
  const proposals: unknown[] = [];
  for (const parent of parents) {
    for (const mutator of mutators) {
      proposals.push(...mutator(parent, examples, rng));
    }
  }
  return proposals;
};

interface EvolutionState {
  readonly population: EvaluatedCandidate[];
  readonly seen: Set<string>;
  timedOutOrFailedCount: number;
}

const evaluateAstBatch = (
  asts: readonly unknown[],
  state: EvolutionState,
  evalOpts: {
    readonly examples: readonly EvolutionExample[];
    readonly limits: ExecutionLimits;
    readonly lossFn: (predicted: unknown, expected: unknown) => number;
    readonly weights: EvolutionScoreWeights | undefined;
  }
): Effect.Effect<void, never> =>
  Effect.gen(function* () {
    for (const ast of asts) {
      const astKey = JSON.stringify(ast) ?? "undefined";
      if (state.seen.has(astKey)) {
        continue;
      }
      state.seen.add(astKey);
      const res = yield* evaluateCandidateAst({ ast, ...evalOpts });
      if (!res.ok) {
        state.timedOutOrFailedCount += 1;
        continue;
      }
      state.population.push(res.candidate);
    }
  });

const bestPopulationScore = (
  population: readonly EvaluatedCandidate[]
): number =>
  population.length > 0
    ? Math.min(...population.map((p) => p.score))
    : Number.POSITIVE_INFINITY;

/**
 * Runs an execution-guided island-model evolutionary search over Lion JSON
 * ASTs using `safeStdlib` + host `ExecutionLimits`. Each round selects the
 * best overall parent plus the best parent on each individual example
 * ("Galapagos" per-example islands) to escape local minima.
 */
export const runIslandEvolution = (
  options: IslandEvolutionOptions
): Effect.Effect<IslandEvolutionResult, never> =>
  Effect.gen(function* () {
    const rng = createPrng(options.seed ?? 42);
    const maxRounds = options.maxRounds ?? 8;
    const earlyStopRounds = options.earlyStopRounds ?? 2;
    const evalOpts = {
      examples: options.examples,
      limits: options.limits ?? { maxDurationMs: 50, maxSteps: 500 },
      lossFn: options.loss ?? defaultLoss,
      weights: options.weights,
    };
    const state: EvolutionState = {
      population: [],
      seen: new Set<string>(),
      timedOutOrFailedCount: 0,
    };

    yield* evaluateAstBatch(options.seeds, state, evalOpts);

    let bestScoreSoFar = bestPopulationScore(state.population);
    let staleRounds = 0;
    let roundsRun = 0;

    for (let round = 0; round < maxRounds; round += 1) {
      const parents = selectIslandParents(
        state.population,
        options.examples.length
      );
      if (parents.length === 0) {
        break;
      }
      roundsRun += 1;
      const proposals = collectRoundProposals(
        parents,
        options.mutators,
        options.examples,
        rng
      );
      yield* evaluateAstBatch(proposals, state, evalOpts);

      const currentBest = bestPopulationScore(state.population);
      const improved = currentBest < bestScoreSoFar - 1e-9;
      bestScoreSoFar = improved ? currentBest : bestScoreSoFar;
      staleRounds = improved ? 0 : staleRounds + 1;
      if (staleRounds >= earlyStopRounds) {
        break;
      }
    }

    state.population.sort(
      (a, b) =>
        Number(b.solvedAll) - Number(a.solvedAll) ||
        a.score - b.score ||
        a.astKey.localeCompare(b.astKey)
    );

    return {
      best: state.population[0] ?? null,
      evaluatedCount: state.population.length,
      population: state.population,
      roundsRun,
      timedOutOrFailedCount: state.timedOutOrFailedCount,
    };
  });
