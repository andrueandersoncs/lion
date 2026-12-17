/**
 * Decision #10: Active Disambiguation (`ActiveDisambiguation.lean`).
 * Sound & complete minimax distinguishing probe selection over finite hypotheses.
 */
export interface Hypothesis<P, O> {
  readonly id: string;
  readonly predict: (probe: P) => O;
}

export interface Observation<P, O> {
  readonly outcome: O;
  readonly probe: P;
}

export type DisambiguationResult<P, O> =
  | { readonly status: "inconsistent" }
  | { readonly status: "resolved"; readonly winner: Hypothesis<P, O> }
  | {
      readonly status: "probe";
      readonly probe: P;
      readonly witnessPair: readonly [string, string];
      readonly worstCaseRemaining: number;
    }
  | {
      readonly status: "indistinguishable";
      readonly remaining: readonly Hypothesis<P, O>[];
    };

/**
 * Filters to hypotheses consistent with `observations` and selects the minimax
 * distinguishing probe guaranteed to strictly reduce worst-case ambiguity.
 */
export const findDistinguishingProbe = <P, O>(
  hypotheses: readonly Hypothesis<P, O>[],
  probes: readonly P[],
  observations: readonly Observation<P, O>[]
): DisambiguationResult<P, O> => {
  const consistent = hypotheses.filter((h) =>
    observations.every((obs) => h.predict(obs.probe) === obs.outcome)
  );
  if (consistent.length === 0) {
    return { status: "inconsistent" };
  }
  if (consistent.length === 1) {
    return { status: "resolved", winner: consistent[0] as Hypothesis<P, O> };
  }

  let bestProbe: P | undefined;
  let bestWorst = consistent.length;
  let bestPair: readonly [string, string] | undefined;

  for (const probe of probes) {
    const buckets = new Map<O, string[]>();
    for (const h of consistent) {
      const o = h.predict(probe);
      let list = buckets.get(o);
      if (list === undefined) {
        list = [];
        buckets.set(o, list);
      }
      list.push(h.id);
    }
    if (buckets.size <= 1) {
      continue;
    }
    let worst = 0;
    for (const b of buckets.values()) {
      if (b.length > worst) {
        worst = b.length;
      }
    }
    if (worst < bestWorst) {
      bestWorst = worst;
      bestProbe = probe;
      const keys = [...buckets.keys()];
      const b0 = buckets.get(keys[0] as O) as string[];
      const b1 = buckets.get(keys[1] as O) as string[];
      bestPair = [b0[0] as string, b1[0] as string];
    }
  }

  if (bestProbe !== undefined && bestPair !== undefined) {
    return {
      status: "probe",
      probe: bestProbe,
      witnessPair: bestPair,
      worstCaseRemaining: bestWorst,
    };
  }
  return { status: "indistinguishable", remaining: consistent };
};
