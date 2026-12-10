/**
 * Aggregates combine values a rule body matches into one value per group (and back the `aggregate` module on plain lists).
 */

import { Effect, Exit, Option } from "effect";
import { asLogicFailure, expectsSuffix } from "@/errors/evaluation";
import {
  clampBinIndex,
  isFanoutSensitiveAggregateKind,
  isKnownAggregateKind,
  LATTICE_AGGREGATE_KINDS,
  lttbBucketOffset,
  lttbOutputLength,
  medianLowerIndex,
  medianUpperIndex,
  prefersByKey,
  prefersShortest,
} from "@/logic/aggregate-kernel";
import { isBuiltinLatticeAggregate } from "@/logic/calm-kernel";
import {
  type CustomMerge,
  compareValues,
  DeferredCall,
  invoke,
  type LionFunction,
  type MergeKind,
  show,
  valueKey,
} from "@/logic/terms";
import {
  absolute,
  sum as add,
  ceilingOf,
  compareNumbers,
  floorOf,
  isInteger,
  isNumber,
  type LionNumber,
  product as mul,
  quotient,
  difference as sub,
  toNearest,
} from "@/numbers/exact";

export interface Aggregator {
  /** Describes why the values cannot be combined, or undefined when they can. */
  readonly check: (values: readonly unknown[]) => string | undefined;
  /** Combines the values. Runs only after `check` accepts them. */
  readonly fold: (values: readonly unknown[]) => unknown;
  /**
   * Lattice aggregates combine one more value into a result that only moves
   * one way, so a recursive rule can aggregate with them and still settle.
   * `join(fold(values), value)` equals `fold([...values, value])`.
   */
  readonly join?: (current: unknown, value: unknown) => unknown;
  /**
   * The result is one of the values, so the match that produced it explains
   * the result on its own.
   */
  readonly selects: boolean;
}

const ON_LIST = new Map<string, unknown>();

const anyValues = (): undefined => undefined;

const onlyNumbers = (values: readonly unknown[]): string | undefined => {
  const bad = values.find((value) => !isNumber(value));
  return bad === undefined ? undefined : expectsSuffix("numbers", bad);
};

/** Numbers and strings both have a natural order; mixing them does not. */
const onlyComparable = (values: readonly unknown[]): string | undefined => {
  const first = values[0];
  if (first === undefined) {
    return;
  }
  const numbers = isNumber(first);
  const bad = values.find((value) =>
    numbers ? !isNumber(value) : typeof value !== "string"
  );
  return bad === undefined
    ? undefined
    : `expects all numbers or all strings, but found ${show(first)} and ${show(bad)}`;
};

const onlyLists = (values: readonly unknown[]): string | undefined => {
  const bad = values.find(
    (value) => !(Array.isArray(value) || typeof value === "string")
  );
  return bad === undefined ? undefined : expectsSuffix("lists or strings", bad);
};

const onlyArrays = (values: readonly unknown[]): string | undefined => {
  const bad = values.find((value) => !Array.isArray(value));
  return bad === undefined ? undefined : expectsSuffix("lists", bad);
};

/** `[key, value]` pairs whose keys are all numbers or all strings. */
const onlyPairs = (values: readonly unknown[]): string | undefined => {
  const bad = values.find(
    (value) => !(Array.isArray(value) && value.length === 2)
  );
  if (bad !== undefined) {
    return expectsSuffix("[key, value] pairs", bad);
  }
  return onlyComparable(
    (values as readonly [unknown, unknown][]).map((pair) => pair[0])
  );
};

/** The exact middle number, or the exact mean of the two middle numbers. */
const median = (values: readonly unknown[]): unknown => {
  if (values.length === 0) {
    return null;
  }
  const ordered = [...(values as readonly LionNumber[])].sort(compareNumbers);
  const lo = medianLowerIndex(ordered.length);
  const hi = medianUpperIndex(ordered.length);
  return lo === hi
    ? ordered[lo]
    : quotient(add(ordered[lo] as LionNumber, ordered[hi] as LionNumber), 2);
};

/** The value of the `[key, value]` pair with the least or greatest key; ties go to the smaller value. */
const byKey =
  (descending: boolean): ((values: readonly unknown[]) => unknown) =>
  (values: readonly unknown[]) => {
    if (values.length === 0) {
      return null;
    }
    const pairs = values as readonly [unknown, unknown][];
    let best = pairs[0] as [unknown, unknown];
    for (let at = 1; at < pairs.length; at += 1) {
      const pair = pairs[at] as [unknown, unknown];
      const order = compareValues(pair[0], best[0]);
      if (
        prefersByKey(
          descending,
          order,
          order === 0 ? compareValues(pair[1], best[1]) : 0
        )
      ) {
        best = pair;
      }
    }
    return best[1];
  };

/** The exact sum of numbers. */
const sum = (values: readonly unknown[]): LionNumber =>
  (values as readonly LionNumber[]).reduce<LionNumber>(add, 0);

const distinct = (values: readonly unknown[]): unknown[] => {
  const unique = new Map<string, unknown>();
  for (const value of values) {
    unique.set(valueKey(value), value);
  }
  return [...unique.values()];
};

const sorted = (values: readonly unknown[]): unknown[] =>
  [...values].sort(compareValues);

/** A lattice aggregate that keeps whichever value `better` prefers. */
const selecting = (
  check: Aggregator["check"],
  better: (value: unknown, current: unknown) => boolean
): Aggregator => {
  const join = (current: unknown, value: unknown) =>
    better(value, current) ? value : current;
  return {
    check,
    fold: (values) => (values.length === 0 ? null : values.reduce(join)),
    join,
    selects: true,
  };
};

const length = (value: unknown): number => (value as string | unknown[]).length;

const union = (values: readonly unknown[]): unknown[] =>
  sorted(distinct((values as readonly unknown[][]).flat()));

/** Registers the function an aggregate of a kind calls on a list. */
export const registerAggregate = (kind: string, onList: unknown): void => {
  ON_LIST.set(kind, onList);
};

/** An aggregate of a kind over a term, as a rule head holds one. */
export const aggregateCall = (kind: MergeKind, term: unknown): DeferredCall =>
  typeof kind === "string"
    ? new DeferredCall(ON_LIST.get(kind), `aggregate/${kind}`, [term], kind)
    : new DeferredCall(kind.fn, kind.written, [term], kind);

/** True when a built-in aggregate or solver-certified custom merge forms a join-semilattice. */
export const isLatticeMerge = (kind: MergeKind): boolean =>
  typeof kind === "string" ? isBuiltinLatticeAggregate(kind) : kind.aci;

/** Runs a user-defined two-argument merge lambda synchronously inside aggregation. */
const runCustomJoin = (
  custom: CustomMerge,
  current: unknown,
  value: unknown
): unknown => {
  const exit = Effect.runSyncExit(
    invoke(custom.fn as LionFunction, [current, value]) as Effect.Effect<
      unknown,
      unknown
    >
  );
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  const error = Option.getOrUndefined(Exit.findErrorOption(exit));
  throw asLogicFailure(error ?? "merge failed");
};

const customAggregator = (custom: CustomMerge): Aggregator => {
  const join = (current: unknown, value: unknown) =>
    runCustomJoin(custom, current, value);
  return {
    check: anyValues,
    fold: (values) => (values.length === 0 ? null : values.reduce(join)),
    ...(custom.aci ? { join } : {}),
    selects: false,
  };
};

/** `[x, y]` pairs where both coordinates are exact numbers. */
const onlyNumberPairs = (values: readonly unknown[]): string | undefined => {
  const bad = values.find(
    (value) =>
      !(
        Array.isArray(value) &&
        value.length === 2 &&
        isNumber(value[0]) &&
        isNumber(value[1])
      )
  );
  return bad === undefined ? undefined : expectsSuffix("numbers", bad);
};

/** `[p, value]` pairs where `p` is a constant rational in `[0, 1]` and `value` is a number. */
const onlyQuantilePairs = (values: readonly unknown[]): string | undefined => {
  if (values.length === 0) {
    return;
  }
  const bad = values.find(
    (value) =>
      !(
        Array.isArray(value) &&
        value.length === 2 &&
        isNumber(value[0]) &&
        compareNumbers(value[0] as LionNumber, 0) >= 0 &&
        compareNumbers(value[0] as LionNumber, 1) <= 0 &&
        isNumber(value[1])
      )
  );
  if (bad !== undefined) {
    return expectsSuffix("[key, value] pairs", bad);
  }
  const p0 = (values[0] as readonly [LionNumber, LionNumber])[0] as LionNumber;
  const mismatch = values.find(
    (value) =>
      compareNumbers(
        (value as readonly [LionNumber, LionNumber])[0] as LionNumber,
        p0
      ) !== 0
  );
  return mismatch === undefined
    ? undefined
    : expectsSuffix("numbers", (mismatch as readonly unknown[])[0]);
};

/** `[bins, value]` pairs where `bins` is a constant positive integer and `value` is a number. */
const onlyBinnedPairs = (values: readonly unknown[]): string | undefined => {
  if (values.length === 0) {
    return;
  }
  const bad = values.find(
    (value) =>
      !(
        Array.isArray(value) &&
        value.length === 2 &&
        isInteger(value[0]) &&
        compareNumbers(value[0] as LionNumber, 1) >= 0 &&
        isNumber(value[1])
      )
  );
  if (bad !== undefined) {
    return expectsSuffix("[key, value] pairs", bad);
  }
  const b0 = (values[0] as readonly [LionNumber, LionNumber])[0] as LionNumber;
  const mismatch = values.find(
    (value) =>
      compareNumbers(
        (value as readonly [LionNumber, LionNumber])[0] as LionNumber,
        b0
      ) !== 0
  );
  return mismatch === undefined
    ? undefined
    : expectsSuffix("numbers", (mismatch as readonly unknown[])[0]);
};

/** `[threshold, x, y]` triples where `threshold` is a constant positive integer and `x`, `y` are numbers. */
const onlyLttbTriples = (values: readonly unknown[]): string | undefined => {
  if (values.length === 0) {
    return;
  }
  const bad = values.find(
    (value) =>
      !(
        Array.isArray(value) &&
        value.length === 3 &&
        isInteger(value[0]) &&
        compareNumbers(value[0] as LionNumber, 1) >= 0 &&
        isNumber(value[1]) &&
        isNumber(value[2])
      )
  );
  if (bad !== undefined) {
    return expectsSuffix("lists", bad);
  }
  const t0 = (
    values[0] as readonly [LionNumber, LionNumber, LionNumber]
  )[0] as LionNumber;
  const mismatch = values.find(
    (value) =>
      compareNumbers(
        (
          value as readonly [LionNumber, LionNumber, LionNumber]
        )[0] as LionNumber,
        t0
      ) !== 0
  );
  return mismatch === undefined
    ? undefined
    : expectsSuffix("numbers", (mismatch as readonly unknown[])[0]);
};

/** Deterministic in-place QuickSelect returning the `k`-th smallest exact `LionNumber`. */
const quickSelectNumber = (arr: LionNumber[], k: number): LionNumber => {
  let left = 0;
  let right = arr.length - 1;
  while (left < right) {
    const pivotIdx = Math.floor((left + right) / 2);
    const pivotVal = arr[pivotIdx] as LionNumber;
    arr[pivotIdx] = arr[right] as LionNumber;
    arr[right] = pivotVal;
    let store = left;
    for (let i = left; i < right; i += 1) {
      if (compareNumbers(arr[i] as LionNumber, pivotVal) < 0) {
        const tmp = arr[store] as LionNumber;
        arr[store] = arr[i] as LionNumber;
        arr[i] = tmp;
        store += 1;
      }
    }
    arr[right] = arr[store] as LionNumber;
    arr[store] = pivotVal;
    if (k === store) {
      return arr[k] as LionNumber;
    }
    if (k < store) {
      right = store - 1;
    } else {
      left = store + 1;
    }
  }
  return arr[k] as LionNumber;
};

/** Exact rational R-7 linearly interpolated quantile over `[p, value]` pairs using QuickSelect. */
const quantileFold = (values: readonly unknown[]): unknown => {
  if (values.length === 0) {
    return null;
  }
  const pairs = values as readonly [LionNumber, LionNumber][];
  const p = (pairs[0] as readonly [LionNumber, LionNumber])[0] as LionNumber;
  const arr = pairs.map((pair) => pair[1] as LionNumber);
  const n = arr.length;
  if (n === 1) {
    return arr[0];
  }
  const pos = mul(p, n - 1);
  const lo = toNearest(floorOf(pos));
  const hi = toNearest(ceilingOf(pos));
  const loVal = quickSelectNumber(arr, lo);
  if (lo === hi) {
    return loVal;
  }
  let hiVal = arr[hi] as LionNumber;
  for (let i = hi + 1; i < n; i += 1) {
    const cand = arr[i] as LionNumber;
    if (compareNumbers(cand, hiVal) < 0) {
      hiVal = cand;
    }
  }
  const weight = sub(pos, lo);
  return add(loVal, mul(weight, sub(hiVal, loVal)));
};

/** Exact rational population (`sample = false`) or sample (`sample = true`) variance. */
const varianceFold =
  (sample: boolean): ((values: readonly unknown[]) => unknown) =>
  (values: readonly unknown[]) => {
    const n = values.length;
    if (n === 0 || (sample && n < 2)) {
      return null;
    }
    const nums = values as readonly LionNumber[];
    const mean = quotient(sum(nums), n) as LionNumber;
    let total = 0 as LionNumber;
    for (const v of nums) {
      const d = sub(v, mean);
      total = add(total, mul(d, d));
    }
    return quotient(total, sample ? n - 1 : n);
  };

/** Exact rational population (`sample = false`) or sample (`sample = true`) covariance over `[x, y]` pairs. */
const covarFold =
  (sample: boolean): ((values: readonly unknown[]) => unknown) =>
  (values: readonly unknown[]) => {
    const n = values.length;
    if (n === 0 || (sample && n < 2)) {
      return null;
    }
    const pairs = values as readonly [LionNumber, LionNumber][];
    let sumX = 0 as LionNumber;
    let sumY = 0 as LionNumber;
    for (const pair of pairs) {
      sumX = add(sumX, pair[0]);
      sumY = add(sumY, pair[1]);
    }
    const meanX = quotient(sumX, n) as LionNumber;
    const meanY = quotient(sumY, n) as LionNumber;
    let total = 0 as LionNumber;
    for (const pair of pairs) {
      total = add(total, mul(sub(pair[0], meanX), sub(pair[1], meanY)));
    }
    return quotient(total, sample ? n - 1 : n);
  };

/** Exact value-frequency histogram returning `[value, count]` pairs sorted by `compareValues`. */
const histogram = (values: readonly unknown[]): unknown[] => {
  const counts = new Map<string, [unknown, number]>();
  for (const value of values) {
    const k = valueKey(value);
    const entry = counts.get(k);
    if (entry === undefined) {
      counts.set(k, [value, 1]);
    } else {
      entry[1] = entry[1] + 1;
    }
  }
  return [...[...counts.values()]].sort((a, b) => compareValues(a[0], b[0]));
};

/** Exact rational equi-width binned histogram over `[bins, value]` pairs. */
const binnedHistogramFold = (values: readonly unknown[]): unknown[] => {
  if (values.length === 0) {
    return [];
  }
  const pairs = values as readonly [LionNumber, LionNumber][];
  const bins = toNearest(
    (pairs[0] as readonly [LionNumber, LionNumber])[0] as LionNumber
  );
  let lo = (pairs[0] as readonly [LionNumber, LionNumber])[1] as LionNumber;
  let hi = lo;
  for (let i = 1; i < pairs.length; i += 1) {
    const x = (pairs[i] as readonly [LionNumber, LionNumber])[1] as LionNumber;
    if (compareNumbers(x, lo) < 0) {
      lo = x;
    }
    if (compareNumbers(x, hi) > 0) {
      hi = x;
    }
  }
  if (compareNumbers(lo, hi) === 0) {
    return [{ count: pairs.length, lower: lo, upper: hi }];
  }
  const width = quotient(sub(hi, lo), bins) as LionNumber;
  const counts = [] as number[];
  for (let i = 0; i < bins; i += 1) {
    counts.push(0);
  }
  for (const pair of pairs) {
    const x = pair[1];
    const rawIdx = toNearest(
      floorOf(quotient(sub(x, lo), width) as LionNumber)
    );
    const idx = clampBinIndex(rawIdx, bins);
    counts[idx] = (counts[idx] as number) + 1;
  }
  const out = [] as unknown[];
  for (let i = 0; i < bins; i += 1) {
    out.push({
      count: counts[i],
      lower: i === 0 ? lo : add(lo, mul(i, width)),
      upper: i === bins - 1 ? hi : add(lo, mul(i + 1, width)),
    });
  }
  return out;
};

/** Exact rational 2x triangle area `|(ax - cx)(by - ay) - (ax - bx)(cy - ay)|` with zero floating-point overflow. */
const lttbArea2x = (
  ax: LionNumber,
  ay: LionNumber,
  bx: LionNumber,
  by: LionNumber,
  cx: LionNumber,
  cy: LionNumber
): LionNumber =>
  absolute(sub(mul(sub(ax, cx), sub(by, ay)), mul(sub(ax, bx), sub(cy, ay))));

/** Exact rational Largest-Triangle-Three-Buckets (LTTB) chart downsampling over `[threshold, x, y]` triples. */
const lttbFold = (values: readonly unknown[]): unknown[] => {
  if (values.length === 0) {
    return [];
  }
  const triples = values as readonly [LionNumber, LionNumber, LionNumber][];
  const threshold = toNearest(
    (
      triples[0] as readonly [LionNumber, LionNumber, LionNumber]
    )[0] as LionNumber
  );
  const points = [
    ...triples.map((t) => [t[1], t[2]] as [LionNumber, LionNumber]),
  ].sort((a, b) => {
    const xc = compareNumbers(a[0], b[0]);
    return xc === 0 ? compareNumbers(a[1], b[1]) : xc;
  });
  const n = points.length;
  if (lttbOutputLength(n, threshold) === n) {
    return points;
  }
  if (threshold === 1) {
    return [points[0]];
  }
  if (threshold === 2) {
    return [points[0], points[n - 1]];
  }
  const out = [points[0]] as [LionNumber, LionNumber][];
  let prev = points[0] as [LionNumber, LionNumber];
  const buckets = threshold - 2;
  for (let bucket = 0; bucket < buckets; bucket += 1) {
    const rangeStart = lttbBucketOffset(bucket, n, threshold);
    const rawEnd = lttbBucketOffset(bucket + 1, n, threshold);
    const rangeEnd = rawEnd < n - 1 ? rawEnd : n - 1;
    let avgX = (points[n - 1] as [LionNumber, LionNumber])[0] as LionNumber;
    let avgY = (points[n - 1] as [LionNumber, LionNumber])[1] as LionNumber;
    if (bucket + 1 < buckets) {
      const nextStart = rangeEnd;
      const rawNextEnd = lttbBucketOffset(bucket + 2, n, threshold);
      const nextEnd = rawNextEnd < n - 1 ? rawNextEnd : n - 1;
      const nextCount = nextEnd - nextStart;
      if (nextCount > 0) {
        let sx = 0 as LionNumber;
        let sy = 0 as LionNumber;
        for (let j = nextStart; j < nextEnd; j += 1) {
          const pt = points[j] as [LionNumber, LionNumber];
          sx = add(sx, pt[0]);
          sy = add(sy, pt[1]);
        }
        avgX = quotient(sx, nextCount) as LionNumber;
        avgY = quotient(sy, nextCount) as LionNumber;
      }
    }
    let best = points[rangeStart] as [LionNumber, LionNumber];
    let bestArea = lttbArea2x(prev[0], prev[1], avgX, avgY, best[0], best[1]);
    for (let j = rangeStart + 1; j < rangeEnd; j += 1) {
      const pt = points[j] as [LionNumber, LionNumber];
      const area = lttbArea2x(prev[0], prev[1], avgX, avgY, pt[0], pt[1]);
      if (compareNumbers(area, bestArea) > 0) {
        best = pt;
        bestArea = area;
      }
    }
    out.push(best);
    prev = best;
  }
  out.push(points[n - 1] as [LionNumber, LionNumber]);
  return out;
};

/** True when an aggregate depends on duplicate multiplicities, single-sourced from verified `aggregate-kernel` (`isFanoutSensitiveAggregateKind`) for built-ins and `!kind.aci` for custom merges. */
export const isMultiplicitySensitive = (kind: MergeKind): boolean =>
  typeof kind === "string" ? isFanoutSensitiveAggregateKind(kind) : !kind.aci;

/** Resolves a built-in aggregate name or custom merge descriptor into an `Aggregator`. */
export const aggregator = (kind: MergeKind): Aggregator => {
  if (typeof kind !== "string") {
    return customAggregator(kind);
  }
  const found = isKnownAggregateKind(kind) ? AGGREGATORS[kind] : undefined;
  if (found === undefined) {
    throw new Error(`Unknown aggregate "${kind}".`);
  }
  return found;
};

/** Canonical [aggregates] hint for nested aggregate calls inside a rule head. */
export const aggregateWholeArgHint = (kind: string): string =>
  ` As a whole argument of a rule head, aggregate/${kind} combines one value from every match. To combine each match's own list, do it in the body, as in ["=", "?result", ["aggregate/${kind}", "?list"]].`;

/** Canonical [aggregates] error when an aggregate is called on a non-list in plain code. */
export const aggregatePlainListMsg = (
  kind: string,
  shownList: string
): string =>
  `aggregate/${kind} expects a list, but found ${shownList}. An aggregate combines a rule's matches only as a whole argument of the rule's head.`;

/** Canonical [aggregates] lint warning when a relation mixes aggregating and non-aggregating rules. */
export const aggregateMixedRelationMsg = (rel: string): string =>
  `Relation "${rel}" mixes an aggregating rule with a non-aggregating rule; compute the aggregate in a separate helper relation.`;

/** Canonical [aggregates] lint warning for non-unique join fanout inflating an aggregate. */
export const aggregateJoinFanoutMsg = (
  aggName: string,
  measuredName: string,
  detail: string,
  colList: string
): string =>
  `${aggName} over "${measuredName}" may be inflated by joining "${detail}" on non-unique column ${colList}: each "${measuredName}" row is counted once per matching "${detail}" row. Pre-aggregate "${detail}" in a separate rule grouped by ${colList} before joining, or use aggregate/countUnique.`;

export const AGGREGATORS: Readonly<Record<string, Aggregator>> = {
  count: { check: anyValues, fold: (values) => values.length, selects: false },
  countUnique: {
    check: anyValues,
    fold: (values) => distinct(values).length,
    selects: false,
  },
  sum: { check: onlyNumbers, fold: sum, selects: false },
  mean: {
    check: onlyNumbers,
    fold: (values) =>
      values.length === 0 ? null : quotient(sum(values), values.length),
    selects: false,
  },
  median: { check: onlyNumbers, fold: median, selects: false },
  quantile: { check: onlyQuantilePairs, fold: quantileFold, selects: false },
  variance: { check: onlyNumbers, fold: varianceFold(false), selects: false },
  varianceSample: {
    check: onlyNumbers,
    fold: varianceFold(true),
    selects: false,
  },
  covar: { check: onlyNumberPairs, fold: covarFold(false), selects: false },
  covarSample: {
    check: onlyNumberPairs,
    fold: covarFold(true),
    selects: false,
  },
  histogram: { check: anyValues, fold: histogram, selects: false },
  binnedHistogram: {
    check: onlyBinnedPairs,
    fold: binnedHistogramFold,
    selects: false,
  },
  lttb: { check: onlyLttbTriples, fold: lttbFold, selects: false },
  argMin: { check: onlyPairs, fold: byKey(false), selects: false },
  argMax: { check: onlyPairs, fold: byKey(true), selects: false },
  min: selecting(
    onlyComparable,
    (value, current) => compareValues(value, current) < 0
  ),
  max: selecting(
    onlyComparable,
    (value, current) => compareValues(value, current) > 0
  ),
  shortest: selecting(onlyLists, (value, current) => {
    const la = length(value);
    const lb = length(current);
    return prefersShortest(
      la,
      lb,
      la === lb ? compareValues(value, current) : 0
    );
  }),
  union: {
    check: onlyArrays,
    fold: union,
    join: (current, value) => union([current, value]),
    selects: false,
  },
  collect: { check: anyValues, fold: sorted, selects: false },
  unique: {
    check: anyValues,
    fold: (values) => sorted(distinct(values)),
    selects: false,
  },
};

/** Aggregates that can go through recursion. */
export const LATTICE_AGGREGATES: readonly string[] = LATTICE_AGGREGATE_KINDS;
