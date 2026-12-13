/**
 * Transaction log valid-time validation, secondary-index delta propagation, and audit-preserving excision helpers for `LogicDatabase`.
 */

import { Effect } from "effect";
import { LogicError, logicError } from "@/errors/evaluation";
import { isValidTimeWindow } from "@/logic/bitemporal-kernel";
import type { Tuple, TupleSet } from "@/logic/model";
import type { SecondaryIndexRegistry } from "@/logic/secondary-index";

import { isPlainObject } from "@/logic/terms";

// A tuple can escape via a query, a history record, or an assumption.
// Own immutable compound data once at insertion, leaving host values untouched.
const owned = new WeakSet<object>();
const immutableData = (x: unknown): unknown => {
  if (typeof x !== "object" || x === null || owned.has(x)) {
    return x;
  }
  if (!(Array.isArray(x) || isPlainObject(x))) {
    return x;
  }
  const copy = Array.isArray(x)
    ? x.map(immutableData)
    : Object.fromEntries(
        Object.entries(x).map(([k, v]) => [k, immutableData(v)])
      );
  owned.add(copy);
  return Object.freeze(copy);
};
export const immutableTuple = (row: Tuple): Tuple => {
  for (const x of row) {
    if (typeof x === "object" && x !== null && !owned.has(x)) {
      return immutableData(row) as Tuple;
    }
  }
  return row;
};

export interface TxDatomLike {
  readonly added: boolean;
  readonly relation: string;
  readonly tuple: Tuple;
  readonly tx: number;
}

export interface TxRecordLike {
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly timestampMs: number;
  readonly tx: number;
  readonly txData: readonly TxDatomLike[];
  readonly validFrom?: number;
  readonly validTo?: number;
}

export interface ExcisionRecordLike {
  readonly excisedCount: number;
  readonly id: number;
  readonly reason?: string;
  readonly relations: readonly string[];
  readonly timestampMs: number;
}

export interface ExcisableDatabaseLike {
  excisions: ExcisionRecordLike[];
  readonly facts: Map<string, TupleSet>;
  lastTouched: ReadonlySet<string> | undefined;
  revision: number;
  readonly secondaryIndexes: SecondaryIndexRegistry;
  txLog: TxRecordLike[];
}

export type TimePointInput = number | string | Date;

/** Parses a numeric epoch-ms, `Date`, or ISO-8601 string into finite epoch milliseconds, or `undefined` when invalid. */
export const parseTimePoint = (value: unknown): number | undefined => {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : undefined;
  }
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : undefined;
  }
  return undefined;
};

const parseMetaBound = (
  raw: unknown,
  label: "invalid validFrom" | "invalid validTo"
): { readonly error?: LogicError; readonly value?: number } => {
  if (raw === undefined || raw === null) {
    return {};
  }
  const value = parseTimePoint(raw);
  if (value === undefined) {
    return {
      error: new LogicError({
        message: `bitemporal database error (${label}): ${String(raw)}.`,
      }),
    };
  }
  return { value };
};

/** Validates optional `validFrom` / `validTo` transaction metadata, returning parsed ms bounds or a `LogicError`. */
export const parseCommittedValidTime = (
  meta: Readonly<Record<string, unknown>> | undefined
):
  | { readonly error: LogicError }
  | { readonly validFrom?: number; readonly validTo?: number } => {
  if (meta === undefined) {
    return {};
  }
  const fromRes = parseMetaBound(
    meta.validFrom ?? meta.valid_from,
    "invalid validFrom"
  );
  if (fromRes.error !== undefined) {
    return { error: fromRes.error };
  }
  const toRes = parseMetaBound(
    meta.validTo ?? meta.valid_to,
    "invalid validTo"
  );
  if (toRes.error !== undefined) {
    return { error: toRes.error };
  }
  if (
    fromRes.value !== undefined &&
    toRes.value !== undefined &&
    !isValidTimeWindow(fromRes.value, toRes.value)
  ) {
    return {
      error: new LogicError({
        message: `bitemporal database error (invalid valid-time window): validFrom (${fromRes.value}) must be strictly less than validTo (${toRes.value}).`,
      }),
    };
  }
  return {
    ...(fromRes.value === undefined ? {} : { validFrom: fromRes.value }),
    ...(toRes.value === undefined ? {} : { validTo: toRes.value }),
  };
};

/** Propagates committed datom deltas into all registered `SecondaryIndex`es by relation. */
export const propagateSecondaryIndexDeltas = (
  registry: SecondaryIndexRegistry,
  txData: readonly TxDatomLike[]
): void => {
  if (registry.size === 0 || txData.length === 0) {
    return;
  }
  const byRel = new Map<string, { added: Tuple[]; removed: Tuple[] }>();
  for (const datom of txData) {
    let bucket = byRel.get(datom.relation);
    if (bucket === undefined) {
      bucket = { added: [], removed: [] };
      byRel.set(datom.relation, bucket);
    }
    if (datom.added) {
      bucket.added.push(datom.tuple);
    } else {
      bucket.removed.push(datom.tuple);
    }
  }
  for (const [rel, delta] of byRel) {
    registry.applyDelta(rel, delta);
  }
};

/** Permanently removes matching facts from live relations, secondary indexes, and `txLog` while recording an un-excisable `ExcisionRecord`. */
export const exciseDatabaseRecords = (
  database: ExcisableDatabaseLike,
  invalidate: () => void,
  predicate: (datom: {
    readonly relation: string;
    readonly tuple: Tuple;
    readonly tx?: number;
  }) => boolean,
  reason?: string
): Effect.Effect<ExcisionRecordLike, LogicError> =>
  Effect.gen(function* () {
    yield* Effect.void;
    let excisedCount = 0;
    const touchedSet = new Set<string>();
    for (const [name, rows] of database.facts) {
      const toRemove: Tuple[] = [];
      for (const tuple of rows.values()) {
        if (predicate({ relation: name, tuple })) {
          toRemove.push(tuple);
        }
      }
      if (toRemove.length > 0) {
        touchedSet.add(name);
        for (const tuple of toRemove) {
          if (rows.delete(tuple)) {
            excisedCount += 1;
          }
        }
        rows.tidy();
        database.secondaryIndexes.applyDelta(name, {
          added: [],
          removed: toRemove,
        });
      }
    }
    const nextLog: TxRecordLike[] = [];
    for (const rec of database.txLog) {
      const kept: TxDatomLike[] = [];
      for (const datom of rec.txData) {
        if (
          predicate({
            relation: datom.relation,
            tuple: datom.tuple,
            tx: datom.tx,
          })
        ) {
          touchedSet.add(datom.relation);
          excisedCount += 1;
        } else {
          kept.push(datom);
        }
      }
      // A transaction's user metadata can repeat the deleted values.
      const { meta: _, ...header } = rec;
      nextLog.push(
        kept.length === rec.txData.length ? rec : { ...header, txData: kept }
      );
    }
    database.txLog = nextLog;
    invalidate();
    database.revision += 1;
    database.lastTouched = touchedSet;
    const record: ExcisionRecordLike = {
      excisedCount,
      id: database.excisions.length + 1,
      ...(reason === undefined ? {} : { reason }),
      relations: [...touchedSet].sort(),
      timestampMs: Date.now(),
    };
    database.excisions.push(record);
    return record;
  });

/** Returns a `LogicError` Effect when `parseCommittedValidTime` fails. */
export const failValidTimeMeta = (
  message: string
): Effect.Effect<never, LogicError> => logicError(message);

export const pushDatomsForRowsMap = (
  relations: ReadonlyMap<string, { readonly history?: boolean }>,
  rowsByRel: ReadonlyMap<string, TupleSet>,
  added: boolean,
  tx: number,
  txData: TxDatomLike[],
  loggedData: TxDatomLike[]
): void => {
  for (const [relName, rows] of rowsByRel) {
    const keepHistory = relations.get(relName)?.history !== false;
    for (const tuple of rows.values()) {
      const datom: TxDatomLike = { added, relation: relName, tuple, tx };
      txData.push(datom);
      if (keepHistory) {
        loggedData.push(datom);
      }
    }
  }
};

export const collectPureInsertDatomsFromLog = (
  relations: ReadonlyMap<string, { readonly history?: boolean }>,
  facts: ReadonlyMap<string, TupleSet>,
  touched: ReadonlySet<string>,
  rawLog: readonly (readonly [TupleSet, Tuple, number, boolean])[],
  tx: number,
  txData: TxDatomLike[],
  loggedData: TxDatomLike[]
): void => {
  const bySet = new Map<TupleSet, string>();
  for (const relName of touched) {
    const set = facts.get(relName);
    if (set !== undefined) {
      bySet.set(set, relName);
    }
  }
  for (const [set, tuple] of rawLog) {
    const relName = bySet.get(set);
    if (relName === undefined) {
      continue;
    }
    const datom: TxDatomLike = { added: true, relation: relName, tuple, tx };
    txData.push(datom);
    if (relations.get(relName)?.history !== false) {
      loggedData.push(datom);
    }
  }
};
