/**
 * Fast synchronous scalar/row keys, plain aggregate-rule batching, and linear O(k) min/max evaluation preserving exact BigInt rational parity and incremental retraction state.
 */

import { isMultiplicitySensitive } from "@/logic/aggregates";
import type { CompiledRule } from "@/logic/compile";
import {
  DeferredCall,
  isData,
  LogicVariable,
  type MergeKind,
  valueKey,
} from "@/logic/terms";
import {
  compareNumbers,
  isNumber,
  type LionNumber,
  product,
  quotient,
  sum,
} from "@/numbers/exact";

/** Minimal tally state shared with `weights.ts` for exact incremental aggregation and retraction. */
export interface FastTally {
  exact: boolean;
  n: number;
  total: LionNumber;
  readonly values: Map<string, [unknown, number]>;
}

/** Minimal fold state shared with `weights.ts` for grouped aggregate rules. */
export interface FastFold {
  readonly key: readonly unknown[];
  readonly levels: Map<number, FastTally[]>;
  readonly relation: string;
  readonly rule: CompiledRule;
  since: number;
  versions: (readonly [number, readonly unknown[], string])[];
}

const isSimpleJsonString = (s: string): boolean => {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (
      code < 0x20 ||
      code === 0x22 ||
      code === 0x5c ||
      (code >= 0xd8_00 && code <= 0xdf_ff)
    ) {
      return false;
    }
  }
  return true;
};

/** Exact bit-for-bit match with `valueKey(value)` with zero `canonical()` / `JSON.stringify()` overhead for common scalars. */
export const fastScalarKey = (value: unknown): string => {
  if (typeof value === "number") {
    return Number.isFinite(value) && !Object.is(value, -0)
      ? String(value)
      : valueKey(value);
  }
  if (typeof value === "string") {
    return isSimpleJsonString(value) ? `"${value}"` : valueKey(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (value === null) {
    return "null";
  }
  return valueKey(value);
};

/** Exact bit-for-bit match with `valueKey(tuple)` without intermediate array allocation. */
export const fastTupleKey = (tuple: readonly unknown[]): string => {
  const len = tuple.length;
  if (len === 0) {
    return "[]";
  }
  let out = `[${fastScalarKey(tuple[0])}`;
  for (let i = 1; i < len; i += 1) {
    out += `,${fastScalarKey(tuple[i])}`;
  }
  return `${out}]`;
};

/** Exact bit-for-bit match with `valueKey(row)` for a query output row whose keys are a subset of pre-sorted `sortedOutputs`. */
export const fastRowKey = (
  sortedOutputs: readonly string[],
  row: Readonly<Record<string, unknown>>
): string => {
  let out = "{";
  let first = true;
  for (const name of sortedOutputs) {
    if (!Object.hasOwn(row, name) || row[name] === undefined) {
      continue;
    }
    out += `${first ? "" : ","}${fastScalarKey(name)}:${fastScalarKey(row[name])}`;
    first = false;
  }
  return `${out}}`;
};

interface PlainTermSlot {
  readonly constant?: unknown;
  readonly varName?: string;
}

export interface PlainAggregateSpec {
  readonly aggIsCount: readonly boolean[];
  readonly aggSlots: readonly PlainTermSlot[];
  readonly keySlots: readonly (PlainTermSlot | null)[];
  readonly singleKeyPos: number;
}

const toPlainSlot = (arg: unknown): PlainTermSlot | undefined => {
  if (arg instanceof LogicVariable) {
    return { varName: arg.name };
  }
  return isData(arg) ? { constant: arg } : undefined;
};

/** Compiles a plain aggregate rule head (`vars` + data constants only) for zero-Effect synchronous batch accumulation. */
export const compilePlainAggregateRule = (
  rule: CompiledRule
): PlainAggregateSpec | undefined => {
  if (
    rule.aggregates.length === 0 ||
    rule.equates ||
    rule.invents !== undefined
  ) {
    return undefined;
  }
  const aggSet = new Set(rule.aggregates);
  const keySlots: (PlainTermSlot | null)[] = [];
  const aggSlots: PlainTermSlot[] = [];
  const aggIsCount: boolean[] = [];
  let singleKeyPos = -1;
  let keyVarCount = 0;
  for (let pos = 0; pos < rule.head.args.length; pos += 1) {
    const arg = rule.head.args[pos];
    const target = aggSet.has(pos)
      ? arg instanceof DeferredCall && arg.args.length === 1
        ? arg.args[0]
        : undefined
      : arg;
    const slot = target === undefined ? undefined : toPlainSlot(target);
    if (slot === undefined) {
      return undefined;
    }
    if (aggSet.has(pos)) {
      keySlots.push(null);
      aggSlots.push(slot);
      aggIsCount.push((arg as DeferredCall).aggregate === "count");
    } else {
      keySlots.push(slot);
      if (slot.varName !== undefined) {
        keyVarCount += 1;
        singleKeyPos = keyVarCount === 1 ? pos : -1;
      }
    }
  }
  return { aggIsCount, aggSlots, keySlots, singleKeyPos };
};

const readSlot = (
  slot: PlainTermSlot,
  vars: ReadonlyMap<string, unknown>
): unknown =>
  slot.varName === undefined ? slot.constant : vars.get(slot.varName);

const answerHasAllSlots = (
  spec: PlainAggregateSpec,
  vars: ReadonlyMap<string, unknown>
): boolean => {
  for (const slot of spec.aggSlots) {
    if (slot.varName !== undefined && !vars.has(slot.varName)) {
      return false;
    }
  }
  for (const slot of spec.keySlots) {
    if (slot?.varName !== undefined && !vars.has(slot.varName)) {
      return false;
    }
  }
  return true;
};

const buildKeyTuple = (
  keySlots: readonly (PlainTermSlot | null)[],
  vars: ReadonlyMap<string, unknown>
): unknown[] => {
  const key = new Array<unknown>(keySlots.length);
  for (let k = 0; k < keySlots.length; k += 1) {
    const slot = keySlots[k];
    key[k] = slot === null ? null : readSlot(slot as PlainTermSlot, vars);
  }
  return key;
};

const isPrimitiveCacheKey = (value: unknown): boolean =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  value === null;

const addFastRunningTotal = (
  kept: FastTally,
  value: LionNumber,
  by: number
): void => {
  if (
    typeof value === "number" &&
    typeof kept.total === "number" &&
    Number.isSafeInteger(value) &&
    Number.isSafeInteger(kept.total)
  ) {
    const delta = by * value;
    const next = kept.total + delta;
    if (Number.isSafeInteger(delta) && Number.isSafeInteger(next)) {
      kept.total = next;
      return;
    }
  }
  kept.total = sum(kept.total, product(by, value));
};

const updateTalliesForAnswer = (
  tallies: FastTally[],
  aggSlots: readonly PlainTermSlot[],
  aggIsCount: readonly boolean[],
  vars: ReadonlyMap<string, unknown>,
  by: number
): void => {
  for (let a = 0; a < aggSlots.length; a += 1) {
    const kept = tallies[a] as FastTally;
    kept.n += by;
    if (aggIsCount[a]) {
      continue;
    }
    const val = readSlot(aggSlots[a] as PlainTermSlot, vars);
    const vk = fastScalarKey(val);
    const prev = kept.values.get(vk);
    const nextCount = (prev === undefined ? 0 : prev[1]) + by;
    if (nextCount === 0) {
      kept.values.delete(vk);
    } else if (prev === undefined) {
      kept.values.set(vk, [val, nextCount]);
    } else {
      prev[1] = nextCount;
    }
    if (kept.exact) {
      if (isNumber(val)) {
        addFastRunningTotal(kept, val, by);
      } else {
        kept.exact = false;
      }
    }
  }
};

/** Allocates `count` empty `FastTally` records for one aggregate fold level. */
export const makeFastTallies = (count: number): FastTally[] => {
  const out = new Array<FastTally>(count);
  for (let i = 0; i < count; i += 1) {
    out[i] = { exact: true, n: 0, total: 0, values: new Map() };
  }
  return out;
};

const resolveFoldForAnswer = (
  spec: PlainAggregateSpec,
  relation: string,
  vars: ReadonlyMap<string, unknown>,
  singleSlot: PlainTermSlot | undefined,
  singleFoldCache: Map<unknown, FastFold> | undefined,
  getOrCreateFold: (foldKey: string, keyTuple: readonly unknown[]) => FastFold
): FastFold => {
  const rawGroup =
    singleFoldCache !== undefined && singleSlot?.varName !== undefined
      ? vars.get(singleSlot.varName)
      : undefined;
  if (singleFoldCache !== undefined && isPrimitiveCacheKey(rawGroup)) {
    const cached = singleFoldCache.get(rawGroup);
    if (cached !== undefined) {
      return cached;
    }
    const key = buildKeyTuple(spec.keySlots, vars);
    const created = getOrCreateFold(
      `${relation}\u0000${fastTupleKey(key)}`,
      key
    );
    singleFoldCache.set(rawGroup, created);
    return created;
  }
  const key = buildKeyTuple(spec.keySlots, vars);
  return getOrCreateFold(`${relation}\u0000${fastTupleKey(key)}`, key);
};

/** Synchronously accumulates a batch of answers into `support.folds` with exact parity to `combine()`. Returns `false` if any answer needs Effect evaluation. */
const combinePlainAggregateBatch = (
  spec: PlainAggregateSpec,
  relation: string,
  answers: readonly ReadonlyMap<string, unknown>[],
  by: number,
  levelOf: (vars: ReadonlyMap<string, unknown>) => number,
  getOrCreateFold: (foldKey: string, keyTuple: readonly unknown[]) => FastFold,
  makeTallies: (count: number) => FastTally[],
  onTouched: (fold: FastFold) => void
): boolean => {
  for (const vars of answers) {
    if (!answerHasAllSlots(spec, vars)) {
      return false;
    }
  }
  const singleSlot =
    spec.singleKeyPos >= 0
      ? (spec.keySlots[spec.singleKeyPos] as PlainTermSlot)
      : undefined;
  const singleFoldCache =
    singleSlot?.varName !== undefined &&
    spec.keySlots.every(
      (s, i) => i === spec.singleKeyPos || s === null || s.varName === undefined
    )
      ? new Map<unknown, FastFold>()
      : undefined;
  for (const vars of answers) {
    const fold = resolveFoldForAnswer(
      spec,
      relation,
      vars,
      singleSlot,
      singleFoldCache,
      getOrCreateFold
    );
    const level = levelOf(vars);
    let tallies = fold.levels.get(level);
    if (tallies === undefined) {
      tallies = makeTallies(spec.aggSlots.length);
      fold.levels.set(level, tallies);
    }
    updateTalliesForAnswer(tallies, spec.aggSlots, spec.aggIsCount, vars, by);
    if ((tallies[0]?.n ?? 0) === 0) {
      fold.levels.delete(level);
    }
    if (level < fold.since) {
      fold.since = level;
    }
    onTouched(fold);
  }
  return true;
};

const evalNumericMinMax = (
  kept: FastTally,
  wantMax: boolean
): LionNumber | undefined => {
  let best: LionNumber | undefined;
  for (const [val] of kept.values.values()) {
    if (!isNumber(val)) {
      return undefined;
    }
    if (
      best === undefined ||
      (wantMax ? compareNumbers(val, best) > 0 : compareNumbers(val, best) < 0)
    ) {
      best = val;
    }
  }
  return best;
};

const evalStringMinMax = (
  kept: FastTally,
  wantMax: boolean
): string | undefined => {
  let best: string | undefined;
  for (const [val] of kept.values.values()) {
    if (typeof val !== "string") {
      return undefined;
    }
    if (best === undefined || (wantMax ? val > best : val < best)) {
      best = val;
    }
  }
  return best;
};

/** O(k) linear-pass evaluator for `min` and `max` on homogeneous numeric or string tallies; returns `undefined` to fall back on empty or invalid inputs. */
const evalFastLinearMinMax = (
  kind: MergeKind,
  kept: FastTally
): unknown | undefined => {
  if ((kind !== "min" && kind !== "max") || kept.values.size === 0) {
    return undefined;
  }
  const firstEntry = kept.values.values().next().value;
  if (firstEntry === undefined) {
    return undefined;
  }
  const wantMax = kind === "max";
  if (isNumber(firstEntry[0])) {
    return evalNumericMinMax(kept, wantMax);
  }
  return typeof firstEntry[0] === "string"
    ? evalStringMinMax(kept, wantMax)
    : undefined;
};

/** Expands a tally's counted values into an array respecting multiplicity sensitivity. */
export const expandTallyValues = (
  kind: MergeKind,
  kept: FastTally
): unknown[] => {
  const repeats = isMultiplicitySensitive(kind);
  const values: unknown[] = [];
  for (const [value, times] of kept.values.values()) {
    for (let left = repeats ? times : 1; left > 0; left -= 1) {
      values.push(value);
    }
  }
  return values;
};

/** Fast first-level evaluator for `count`, exact `sum`/`mean`, and O(k) linear `min`/`max`; returns `undefined` to fall back to generic folding. */
export const evalFirstAggregate = (
  kind: MergeKind,
  kept: FastTally
): unknown | undefined => {
  if (kind === "count") {
    return kept.n;
  }
  if (kept.exact && kind === "sum") {
    return kept.total;
  }
  if (kept.exact && kind === "mean" && kept.n > 0) {
    return quotient(kept.total, kept.n);
  }
  return evalFastLinearMinMax(kind, kept);
};

/** Adapts `combinePlainAggregateBatch` directly onto a `weights.ts` run context. */
export const runPlainAggregateBatch = <F extends FastFold>(
  spec: PlainAggregateSpec | undefined,
  run: {
    readonly folding: Set<F>;
    readonly support: { readonly folds: Map<string, F> };
  },
  rule: CompiledRule,
  relation: string,
  answers: readonly ReadonlyMap<string, unknown>[],
  by: number,
  neverLevel: number,
  levelOf: (vars: ReadonlyMap<string, unknown>) => number
): boolean => {
  if (spec === undefined) {
    return false;
  }
  const { folds } = run.support;
  return combinePlainAggregateBatch(
    spec,
    relation,
    answers,
    by,
    levelOf,
    (fk, key) => {
      let existing = folds.get(fk);
      if (existing === undefined) {
        existing = {
          key,
          levels: new Map(),
          relation,
          rule,
          since: neverLevel,
          versions: [],
        } as unknown as F;
        folds.set(fk, existing);
      }
      return existing;
    },
    makeFastTallies,
    (f) => {
      run.folding.add(f as F);
    }
  );
};

/** Bounded cache helper for recording undirected query `logicKey`s on a `Model`. */
export const cacheUndirectedGoal = (
  cache: Set<string>,
  key: string | undefined
): void => {
  if (key === undefined) {
    return;
  }
  if (cache.size >= 512) {
    cache.clear();
  }
  cache.add(key);
};
