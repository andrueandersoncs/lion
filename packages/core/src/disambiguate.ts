/**
 * Decision #10: Active Disambiguation (`ActiveDisambiguation.lean`).
 * Sound & complete minimax distinguishing probe selection over finite hypotheses,
 * using canonical structural outcome equality (safe for `Val`, objects, arrays, and primitives).
 */
import { canonicalSortedJson } from "./format.ts";
import { type Val, valKey } from "./value.ts";

const VAL_TAGS = new Set([
  "null",
  "bool",
  "rat",
  "str",
  "arr",
  "obj",
  "adt",
  "hole",
  "bel",
  "unknown",
]);

const isCanonValLike = (x: unknown): x is Val =>
  typeof x === "object" &&
  x !== null &&
  "tag" in x &&
  typeof (x as { readonly tag?: unknown }).tag === "string" &&
  VAL_TAGS.has((x as { readonly tag: string }).tag);

const outcomeKey = (o: unknown): string => {
  if (o === null) {
    return "null";
  }
  const t = typeof o;
  if (t === "string") {
    return `s:${JSON.stringify(o)}`;
  }
  if (t === "number") {
    return `n:${Object.is(o, -0) ? "0" : String(o)}`;
  }
  if (t === "boolean") {
    return `b:${String(o)}`;
  }
  if (t === "bigint") {
    return `bi:${(o as bigint).toString()}`;
  }
  if (t === "undefined") {
    return "undef";
  }
  if (isCanonValLike(o)) {
    return `v:${valKey(o)}`;
  }
  return `j:${canonicalSortedJson(o)}`;
};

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
    observations.every(
      (obs) => outcomeKey(h.predict(obs.probe)) === outcomeKey(obs.outcome)
    )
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
    const buckets = new Map<string, string[]>();
    for (const h of consistent) {
      const k = outcomeKey(h.predict(probe));
      let list = buckets.get(k);
      if (list === undefined) {
        list = [];
        buckets.set(k, list);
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
      const b0 = buckets.get(keys[0] as string) as string[];
      const b1 = buckets.get(keys[1] as string) as string[];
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
