/**
 * Decision #10: Active Disambiguation (`ActiveDisambiguation.lean`).
 * Sound & complete minimax distinguishing probe selection over finite hypotheses,
 * using total canonical structural outcome equality (cycle-safe, BigInt/NaN-safe,
 * and collision-free across `Val`, objects, arrays, and primitives).
 */
import { keyCmp, type Val, valKey } from "./value.ts";

const isCanonVal = (x: unknown, seen = new Set<unknown>()): x is Val => {
  if (typeof x !== "object" || x === null || Array.isArray(x)) {
    return false;
  }
  if (seen.has(x)) {
    return false;
  }
  seen.add(x);
  const o = x as Record<string, unknown>;
  const keys = Object.keys(o);
  let valid = false;
  switch (o.tag) {
    case "null":
      valid = keys.length === 1;
      break;
    case "bool":
      valid = keys.length === 2 && typeof o.value === "boolean";
      break;
    case "str":
      valid = keys.length === 2 && typeof o.value === "string";
      break;
    case "rat": {
      if (
        keys.length === 2 &&
        typeof o.value === "object" &&
        o.value !== null
      ) {
        const r = o.value as Record<string, unknown>;
        valid =
          Object.keys(r).length === 2 &&
          typeof r.num === "bigint" &&
          typeof r.den === "bigint" &&
          r.den > 0n;
      }
      break;
    }
    case "arr":
      valid =
        keys.length === 2 &&
        Array.isArray(o.items) &&
        o.items.every((item) => isCanonVal(item, seen));
      break;
    case "obj":
      valid =
        keys.length === 2 &&
        Array.isArray(o.fields) &&
        o.fields.every(
          (f) =>
            Array.isArray(f) &&
            f.length === 2 &&
            typeof f[0] === "string" &&
            isCanonVal(f[1], seen)
        );
      break;
    case "adt":
      valid =
        keys.length === 3 &&
        typeof o.ctor === "string" &&
        Array.isArray(o.args) &&
        o.args.every((arg) => isCanonVal(arg, seen));
      break;
    case "hole":
      valid = keys.length === 2 && typeof o.label === "string";
      break;
    case "bel": {
      if (
        keys.length === 2 &&
        typeof o.value === "object" &&
        o.value !== null
      ) {
        const b = o.value as Record<string, unknown>;
        valid =
          Object.keys(b).length === 2 &&
          typeof b.lo === "boolean" &&
          typeof b.hi === "boolean";
      }
      break;
    }
    case "unknown":
      valid = keys.length === 2 && typeof o.id === "number";
      break;
    default:
      valid = false;
      break;
  }
  seen.delete(x);
  return valid;
};

const structuralKey = (o: unknown, seen: Map<object, number>): string => {
  if (o === null) {
    return "null";
  }
  const t = typeof o;
  if (t === "string") {
    return `s:${JSON.stringify(o)}`;
  }
  if (t === "number") {
    if (Number.isNaN(o)) {
      return "n:NaN";
    }
    if (Object.is(o, -0)) {
      return "n:0";
    }
    return `n:${String(o)}`;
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
  if (t === "symbol") {
    return `sym:${String(o)}`;
  }
  if (t === "function") {
    return `fn:${(o as { readonly name?: string }).name ?? ""}`;
  }
  const obj = o as object;
  const existing = seen.get(obj);
  if (existing !== undefined) {
    return `@ref:${existing}`;
  }
  if (isCanonVal(obj)) {
    return `v:${valKey(obj)}`;
  }
  const id = seen.size;
  seen.set(obj, id);
  if (Array.isArray(obj)) {
    return `[${obj.map((item) => structuralKey(item, seen)).join(",")}]`;
  }
  const rec = obj as Record<string, unknown>;
  const keys = Object.keys(rec).sort(keyCmp);
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${structuralKey(rec[k], seen)}`)
    .join(",")}}`;
};

const outcomeKey = (o: unknown): string =>
  structuralKey(o, new Map<object, number>());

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
