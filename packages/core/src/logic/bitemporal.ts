/**
 * Bitemporal valid-time views (`valid-at`, `valid-between`, `valid-during`), timestamp/ISO `as-of`/`since` resolution, and queryable full-history Datalog views.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import {
  isValidTimeWindow,
  supersedesEarlierTx,
  validWindowCoversPoint,
  validWindowCoversRange,
  validWindowOverlaps,
} from "@/logic/bitemporal-kernel";
import {
  copyOf,
  type LogicDatabase,
  type TxDatom,
  type TxRecord,
} from "@/logic/database";
import { dbApiError } from "@/logic/datomic";
import { type Tuple, TupleSet } from "@/logic/model";
import { applyDatomAdded } from "@/logic/temporal-view-kernel";
import { type RelationInfo, valueKey } from "@/logic/terms";

export type TimePointInput = number | string | Date;

export interface ValidTimeWindow {
  readonly validFrom?: number;
  readonly validTo?: number;
}

/** Parses a numeric epoch ms, ISO-8601 string, or `Date` into a finite millisecond timestamp. */
export const parseTimePoint = (input: TimePointInput): number | undefined => {
  if (typeof input === "number") {
    return Number.isFinite(input) ? input : undefined;
  }
  if (input instanceof Date) {
    const ms = input.getTime();
    return Number.isFinite(ms) ? ms : undefined;
  }
  if (typeof input === "string") {
    const ms = Date.parse(input);
    return Number.isFinite(ms) ? ms : undefined;
  }
  return undefined;
};

const parseOptionalBound = (
  raw: unknown,
  label: "invalid validFrom" | "invalid validTo"
): Effect.Effect<number | undefined, LogicError> => {
  if (raw === undefined || raw === null) {
    return Effect.succeed(undefined);
  }
  const parsed = parseTimePoint(raw as TimePointInput);
  return parsed === undefined
    ? dbApiError("bitemporal", label, String(raw))
    : Effect.succeed(parsed);
};

/** Extracts and validates optional `validFrom` / `validTo` fields from transaction metadata, failing closed if `validFrom >= validTo`. */
export const extractValidTimeMeta = (
  meta: Readonly<Record<string, unknown>> | undefined
): Effect.Effect<ValidTimeWindow, LogicError> =>
  Effect.gen(function* () {
    if (meta === undefined) {
      return {};
    }
    const validFrom = yield* parseOptionalBound(
      meta.validFrom ?? meta.valid_from,
      "invalid validFrom"
    );
    const validTo = yield* parseOptionalBound(
      meta.validTo ?? meta.valid_to,
      "invalid validTo"
    );
    if (
      validFrom !== undefined &&
      validTo !== undefined &&
      !isValidTimeWindow(validFrom, validTo)
    ) {
      return yield* dbApiError(
        "bitemporal",
        "invalid valid-time window",
        `validFrom (${validFrom}) must be strictly less than validTo (${validTo})`
      );
    }
    return {
      ...(validFrom === undefined ? {} : { validFrom }),
      ...(validTo === undefined ? {} : { validTo }),
    };
  });

const recordValidBounds = (
  rec: TxRecord
): {
  readonly hasFrom: boolean;
  readonly hasTo: boolean;
  readonly validFrom: number;
  readonly validTo: number;
} => {
  const vf =
    rec.validFrom ??
    (rec.meta?.validFrom === undefined
      ? rec.meta?.valid_from === undefined
        ? undefined
        : parseTimePoint(rec.meta.valid_from as TimePointInput)
      : parseTimePoint(rec.meta.validFrom as TimePointInput));
  const vt =
    rec.validTo ??
    (rec.meta?.validTo === undefined
      ? rec.meta?.valid_to === undefined
        ? undefined
        : parseTimePoint(rec.meta.valid_to as TimePointInput)
      : parseTimePoint(rec.meta.validTo as TimePointInput));
  return {
    hasFrom: vf !== undefined,
    hasTo: vt !== undefined,
    validFrom: vf ?? 0,
    validTo: vt ?? 0,
  };
};

const keyIdentityOf = (rel: RelationInfo | undefined, tuple: Tuple): string => {
  const key = rel?.key;
  if (key === undefined || key.length === 0) {
    return valueKey(tuple);
  }
  return valueKey(key.map((col) => tuple[col]));
};

const replayValidTimeView = (
  source: LogicDatabase,
  matchesWindow: (rec: TxRecord) => boolean
): LogicDatabase => {
  const view = copyOf(source, [], "shell");
  const keptLog: TxRecord[] = [];
  const winners = new Map<
    string,
    { readonly added: boolean; readonly tuple: Tuple; readonly tx: number }
  >();
  for (const rec of source.txLog) {
    if (!matchesWindow(rec)) {
      continue;
    }
    keptLog.push(rec);
    for (const datom of rec.txData) {
      const rel = source.relations.get(datom.relation);
      const id = `${datom.relation}\u0000${keyIdentityOf(rel, datom.tuple)}`;
      const prev = winners.get(id);
      if (prev === undefined || supersedesEarlierTx(datom.tx, prev.tx)) {
        winners.set(id, {
          added: applyDatomAdded(datom.added),
          tuple: datom.tuple,
          tx: datom.tx,
        });
      } else if (datom.tx === prev.tx) {
        winners.set(id, {
          added: applyDatomAdded(datom.added),
          tuple: datom.tuple,
          tx: datom.tx,
        });
      }
    }
  }
  for (const [id, state] of winners) {
    if (!state.added) {
      continue;
    }
    const relName = id.slice(0, id.indexOf("\u0000"));
    view.facts.get(relName)?.add(state.tuple);
  }
  view.txLog = keptLog;
  return view;
};

/** Resolves a transaction ID or timestamp/ISO cutoff to a numeric transaction ID ceiling for `as-of` / `since`. */
export const resolveTxCutoff = (
  database: LogicDatabase,
  cutoff: TimePointInput
): Effect.Effect<number, LogicError> => {
  if (typeof cutoff === "number") {
    return Number.isFinite(cutoff)
      ? Effect.succeed(cutoff)
      : dbApiError("db/as-of", "invalid cutoff", String(cutoff));
  }
  const ms = parseTimePoint(cutoff);
  if (ms === undefined) {
    return dbApiError("db/as-of", "invalid timestamp", String(cutoff));
  }
  let maxTx = 0;
  for (const rec of database.txLog) {
    if (rec.timestampMs <= ms && rec.tx > maxTx) {
      maxTx = rec.tx;
    }
  }
  return Effect.succeed(maxTx);
};

/** Constructs a bitemporal read-only view containing facts valid at instant `at` (`[validFrom, validTo)` covers `at`, with latest-tx supersession). */
export const viewDatabaseValidAt = (
  database: LogicDatabase,
  at: TimePointInput
): Effect.Effect<LogicDatabase, LogicError> => {
  const ms = parseTimePoint(at);
  if (ms === undefined) {
    return dbApiError("db/valid-at", "invalid time point", String(at));
  }
  return Effect.succeed(
    replayValidTimeView(database, (rec) => {
      const b = recordValidBounds(rec);
      return validWindowCoversPoint(
        b.hasFrom,
        b.validFrom,
        b.hasTo,
        b.validTo,
        ms
      );
    })
  );
};

/** Constructs a bitemporal view containing facts whose valid-time window overlaps `[from, to)`. */
export const viewDatabaseValidBetween = (
  database: LogicDatabase,
  from: TimePointInput,
  to: TimePointInput
): Effect.Effect<LogicDatabase, LogicError> => {
  const startMs = parseTimePoint(from);
  const endMs = parseTimePoint(to);
  if (startMs === undefined || endMs === undefined) {
    return dbApiError(
      "db/valid-between",
      "invalid time range",
      `${String(from)}..${String(to)}`
    );
  }
  if (!isValidTimeWindow(startMs, endMs)) {
    return dbApiError(
      "db/valid-between",
      "empty valid-time range",
      `${startMs} >= ${endMs}`
    );
  }
  return Effect.succeed(
    replayValidTimeView(database, (rec) => {
      const b = recordValidBounds(rec);
      return validWindowOverlaps(
        b.hasFrom,
        b.validFrom,
        b.hasTo,
        b.validTo,
        startMs,
        endMs
      );
    })
  );
};

/** Constructs a bitemporal view containing facts valid throughout the ENTIRE `[from, to)` interval. */
export const viewDatabaseValidDuring = (
  database: LogicDatabase,
  from: TimePointInput,
  to: TimePointInput
): Effect.Effect<LogicDatabase, LogicError> => {
  const startMs = parseTimePoint(from);
  const endMs = parseTimePoint(to);
  if (startMs === undefined || endMs === undefined) {
    return dbApiError(
      "db/valid-during",
      "invalid time range",
      `${String(from)}..${String(to)}`
    );
  }
  if (!isValidTimeWindow(startMs, endMs)) {
    return dbApiError(
      "db/valid-during",
      "empty valid-time range",
      `${startMs} >= ${endMs}`
    );
  }
  return Effect.succeed(
    replayValidTimeView(database, (rec) => {
      const b = recordValidBounds(rec);
      return validWindowCoversRange(
        b.hasFrom,
        b.validFrom,
        b.hasTo,
        b.validTo,
        startMs,
        endMs
      );
    })
  );
};

const HISTORY_REL: RelationInfo = {
  columns: ["relation", "tuple", "tx", "added", "valid_from", "valid_to"],
  name: "tx_history",
};

const TX_META_REL: RelationInfo = {
  columns: ["tx", "timestamp_ms", "valid_from", "valid_to"],
  key: [0],
  name: "tx_meta",
};

/** Constructs a queryable Datalog `LogicDatabase` over the complete assertion/retraction history (`tx_history` and `tx_meta` relations plus all original relations/rules). */
export const viewDatabaseHistory = (database: LogicDatabase): LogicDatabase => {
  const view = copyOf(database, [], "clone");
  view.relations.set(HISTORY_REL.name, HISTORY_REL);
  view.relations.set(TX_META_REL.name, TX_META_REL);
  const histRows = new TupleSet();
  const metaRows = new TupleSet();
  for (const rec of database.txLog) {
    const b = recordValidBounds(rec);
    const vf = b.hasFrom ? b.validFrom : null;
    const vt = b.hasTo ? b.validTo : null;
    metaRows.add([rec.tx, rec.timestampMs, vf, vt]);
    for (const datom of rec.txData as readonly TxDatom[]) {
      histRows.add([
        datom.relation,
        [...datom.tuple],
        datom.tx,
        datom.added,
        vf,
        vt,
      ]);
    }
  }
  view.facts.set(HISTORY_REL.name, histRows);
  view.facts.set(TX_META_REL.name, metaRows);
  view.model = undefined;
  return view;
};
