/**
 * Approximate Bayesian posterior over competing hypotheses with a Dirichlet-
 * style out-of-model ("Knightian") dummy hypothesis, output-equivalence
 * probability pooling, and OOD divergence abstention.
 *
 * Lives as a userland library outside `@lionlang/core` so Lion's core numbers
 * remain strictly exact arbitrary-precision rationals.
 */

export interface ScoredHypothesis<Output = unknown> {
  readonly id: string;
  readonly output: Output;
  readonly score: number;
}

export interface PosteriorHypothesis<Output = unknown>
  extends ScoredHypothesis<Output> {
  readonly isDummy: boolean;
  readonly probability: number;
}

export interface PooledOutputBucket<Output = unknown> {
  readonly hypothesisIds: readonly string[];
  readonly isDummy: boolean;
  readonly output: Output | null;
  readonly probability: number;
}

export interface BayesianPosteriorOptions {
  readonly dummyScore: number;
  readonly temperature: number;
}

export interface BayesianPosteriorResult<Output = unknown> {
  readonly buckets: readonly PooledOutputBucket<Output>[];
  readonly dummyScore: number;
  readonly hypotheses: readonly PosteriorHypothesis<Output>[];
  readonly outOfModelMass: number;
  readonly temperature: number;
}

export interface AbstentionOptions {
  readonly maxOutOfModelMass?: number;
  readonly minMargin?: number;
  readonly minTopProbability?: number;
}

export interface AbstentionDecision<Output = unknown> {
  readonly action: "abstain" | "predict";
  readonly divergenceDetected: boolean;
  readonly margin: number;
  readonly outOfModelMass: number;
  readonly prediction: Output | null;
  readonly reason: string;
  readonly runnerUpProbability: number;
  readonly topProbability: number;
}

const canonicalOutputKey = (output: unknown): string =>
  JSON.stringify(output) ?? "undefined";

/**
 * Computes `P(h) ∝ exp(-(score(h) - minScore) / T)` over the candidate
 * hypotheses plus a constant-score out-of-model dummy hypothesis, and pools
 * probability mass across hypotheses that yield identical outputs.
 */
export const approximateBayesianPosterior = <Output>(
  candidates: readonly ScoredHypothesis<Output>[],
  options: BayesianPosteriorOptions
): BayesianPosteriorResult<Output> => {
  if (options.temperature <= 0 || !Number.isFinite(options.temperature)) {
    throw new Error(
      "Bayesian posterior temperature must be a finite number > 0."
    );
  }

  const allEntries: {
    readonly id: string;
    readonly isDummy: boolean;
    readonly output: Output | null;
    readonly score: number;
  }[] = [
    ...candidates.map((c) => ({
      id: c.id,
      isDummy: false,
      output: c.output,
      score: c.score,
    })),
    {
      id: "__out_of_model__",
      isDummy: true,
      output: null,
      score: options.dummyScore,
    },
  ];

  let minScore = Number.POSITIVE_INFINITY;
  for (const e of allEntries) {
    if (e.score < minScore) {
      minScore = e.score;
    }
  }

  const weights = allEntries.map((e) =>
    Math.exp(-(e.score - minScore) / options.temperature)
  );
  const weightSum = weights.reduce((acc, w) => acc + w, 0);

  const hypotheses: PosteriorHypothesis<Output>[] = allEntries
    .map((e, idx) => ({
      id: e.id,
      isDummy: e.isDummy,
      output: e.output as Output,
      probability: (weights[idx] ?? 0) / weightSum,
      score: e.score,
    }))
    .sort((a, b) => b.probability - a.probability || a.id.localeCompare(b.id));

  const bucketMap = new Map<
    string,
    {
      readonly hypothesisIds: string[];
      readonly output: Output;
      probability: number;
    }
  >();
  let outOfModelMass = 0;

  for (const h of hypotheses) {
    if (h.isDummy) {
      outOfModelMass += h.probability;
      continue;
    }
    const key = canonicalOutputKey(h.output);
    const existing = bucketMap.get(key);
    if (existing === undefined) {
      bucketMap.set(key, {
        hypothesisIds: [h.id],
        output: h.output,
        probability: h.probability,
      });
    } else {
      existing.probability += h.probability;
      existing.hypothesisIds.push(h.id);
    }
  }

  const buckets: PooledOutputBucket<Output>[] = [
    ...[...bucketMap.values()].map((b) => ({
      hypothesisIds: b.hypothesisIds,
      isDummy: false,
      output: b.output,
      probability: b.probability,
    })),
    {
      hypothesisIds: ["__out_of_model__"],
      isDummy: true,
      output: null,
      probability: outOfModelMass,
    },
  ].sort((a, b) => b.probability - a.probability);

  return {
    buckets,
    dummyScore: options.dummyScore,
    hypotheses,
    outOfModelMass,
    temperature: options.temperature,
  };
};

/**
 * Decides whether to emit the top pooled prediction or safely abstain when
 * out-of-model ("Knightian") uncertainty is too high or competing hypotheses
 * diverge closely on an out-of-distribution input.
 */
export const decideWithAbstention = <Output>(
  posterior: BayesianPosteriorResult<Output>,
  options: AbstentionOptions = {}
): AbstentionDecision<Output> => {
  const maxOutOfModelMass = options.maxOutOfModelMass ?? 0.35;
  const minTopProbability = options.minTopProbability ?? 0.5;
  const minMargin = options.minMargin ?? 0.2;

  const realBuckets = posterior.buckets.filter((b) => !b.isDummy);
  const top = realBuckets[0];
  const runnerUp = realBuckets[1];
  const topProbability = top?.probability ?? 0;
  const runnerUpProbability = runnerUp?.probability ?? 0;
  const margin = topProbability - runnerUpProbability;
  const divergenceDetected = runnerUp !== undefined && margin < minMargin;

  if (top === undefined) {
    return {
      action: "abstain",
      divergenceDetected: false,
      margin: 0,
      outOfModelMass: posterior.outOfModelMass,
      prediction: null,
      reason: "no real hypotheses in posterior",
      runnerUpProbability: 0,
      topProbability: 0,
    };
  }
  if (posterior.outOfModelMass > maxOutOfModelMass) {
    return {
      action: "abstain",
      divergenceDetected,
      margin,
      outOfModelMass: posterior.outOfModelMass,
      prediction: null,
      reason: `out-of-model mass ${posterior.outOfModelMass.toFixed(3)} exceeds ${maxOutOfModelMass}`,
      runnerUpProbability,
      topProbability,
    };
  }
  if (divergenceDetected) {
    return {
      action: "abstain",
      divergenceDetected: true,
      margin,
      outOfModelMass: posterior.outOfModelMass,
      prediction: null,
      reason: `competing hypotheses diverge (margin ${margin.toFixed(3)} < ${minMargin})`,
      runnerUpProbability,
      topProbability,
    };
  }
  if (topProbability < minTopProbability) {
    return {
      action: "abstain",
      divergenceDetected: false,
      margin,
      outOfModelMass: posterior.outOfModelMass,
      prediction: null,
      reason: `top probability ${topProbability.toFixed(3)} below ${minTopProbability}`,
      runnerUpProbability,
      topProbability,
    };
  }
  return {
    action: "predict",
    divergenceDetected: false,
    margin,
    outOfModelMass: posterior.outOfModelMass,
    prediction: top.output,
    reason: "confident consensus",
    runnerUpProbability,
    topProbability,
  };
};
