/**
 * Datomic & DataScript-inspired capabilities for Lion: declarative explicit-stack `pull`, temporal views (`as-of` / `since`), composable `filter` views, queryable transaction log/history, bounded relation introspection (`db/describe`), and observer-backed per-clause `query-stats` profiling.
 */

import { Effect } from "effect";
import { type LogicError, logicError } from "@/errors/evaluation";
import { analyzeCalm, type CalmAnalysis } from "@/logic/calm";
import type { EffectTier } from "@/logic/calm-kernel";
import type { Literal } from "@/logic/compile";
import {
  copyOf,
  type LogicDatabase,
  type TxDatom,
  type TxRecord,
} from "@/logic/database";
import { type QueryObserver, type Tuple, TupleSet } from "@/logic/model";

const clampDescribeCount = (
  total: number,
  cursor: number,
  limit: number
): number => {
  if (total <= 0 || cursor >= total) {
    return 0;
  }
  const start = Math.max(0, cursor);
  return limit < 0 ? total - start : Math.min(limit, total - start);
};

import { discoverForeignKeys } from "@/logic/ontology";
import {
  clampPullLimit,
  isReverseRefName,
  shouldRecursePull,
} from "@/logic/pull-kernel";
import {
  applyDatomAdded,
  txInRange,
  visibleAsOf,
  visibleSince,
} from "@/logic/temporal-view-kernel";
import {
  Atom,
  cartesianProductWarningMsg,
  isPlainObject,
  type RelationInfo,
  show,
  termVariables,
  valueKey,
} from "@/logic/terms";

export interface ClauseStats {
  readonly bindsIn: readonly string[];
  readonly bindsOut: readonly string[];
  readonly clause: string;
  readonly expansion: number;
  readonly ms: number;
  readonly rowsIn: number;
  readonly rowsOut: number;
}

export interface QueryStatsWarning {
  readonly clause: string;
  readonly kind: "unbound-vars";
  readonly message: string;
}

export interface QueryStatsReport {
  readonly clauses: readonly ClauseStats[];
  readonly resultCount: number;
  readonly topExpansions: readonly ClauseStats[];
  readonly totalMs: number;
  readonly warnings: readonly QueryStatsWarning[];
}

export interface QueryStatsCollector extends QueryObserver {
  readonly finish: (resultCount: number) => QueryStatsReport;
}

export interface DescribeRelationOptions {
  readonly cursor?: number;
  readonly includeSamples?: boolean;
  readonly limit?: number;
}

export interface NumericBound {
  readonly max: number;
  readonly min: number;
}

export interface RelationCalmSummary {
  readonly confluent: boolean;
  readonly effectTier: EffectTier;
}

export interface RelationDescription {
  readonly calm: RelationCalmSummary;
  readonly columns: readonly string[];
  readonly cursor: number;
  readonly nextCursor: number | null;
  readonly numericBounds: Readonly<Record<string, NumericBound>>;
  readonly observedTypes: Readonly<Record<string, readonly string[]>>;
  readonly payloadFields: Readonly<
    Record<string, Readonly<Record<string, readonly string[]>>>
  >;
  readonly relation: string;
  readonly sampledRows: number;
  readonly samples?: readonly Readonly<Record<string, unknown>>[];
  readonly totalRows: number;
  readonly truncated: boolean;
}

export interface FilterDatomInput {
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly relation: string;
  readonly tuple: Tuple;
  readonly tx?: number;
}

interface ObservedStepAcc {
  readonly bindsIn: Set<string>;
  readonly bindsOut: Set<string>;
  readonly end: number;
  readonly literals: readonly Literal[];
  ms: number;
  rowsIn: number;
  rowsOut: number;
}

interface ObservedBody {
  readonly body: readonly Literal[];
  readonly steps: Map<number, ObservedStepAcc>;
}

interface PullTarget {
  readonly relation: RelationInfo;
  readonly tuple: Tuple;
}

interface ResolvedPullTargets {
  readonly many: boolean;
  readonly targets: readonly PullTarget[];
}

interface PullFrame {
  readonly ancestors: ReadonlySet<string>;
  readonly depth: number;
  itemIndex: number;
  readonly maxDepth: number;
  readonly out: Record<string, unknown>;
  readonly pattern: readonly unknown[];
  readonly relation: RelationInfo;
  readonly tuple: Tuple;
}

/** Returns committed transaction records whose tx ID falls within `[startTx, endTx]`. */
export const txRangeOf = (
  database: LogicDatabase,
  startTx?: number,
  endTx?: number
): readonly TxRecord[] => {
  const out: TxRecord[] = [];
  for (const rec of database.txLog) {
    if (txInRange(rec.tx, startTx, endTx)) {
      out.push(rec);
    }
  }
  return out;
};

/** Returns the datoms recorded for transaction `tx`, or an empty array if not found. */
export const txDataOf = (
  database: LogicDatabase,
  tx: number
): readonly TxDatom[] => {
  for (const rec of database.txLog) {
    if (rec.tx === tx) {
      return rec.txData;
    }
  }
  return [];
};

/** Returns the full chronological sequence of historical datoms across all transactions, optionally filtered by `relationName`. */
export const historyOf = (
  database: LogicDatabase,
  relationName?: string
): readonly TxDatom[] => {
  const out: TxDatom[] = [];
  for (const rec of database.txLog) {
    for (const datom of rec.txData) {
      if (relationName === undefined || datom.relation === relationName) {
        out.push(datom);
      }
    }
  }
  return out;
};

const replayTemporalView = (
  source: LogicDatabase,
  txCutoff: number,
  mode: "as-of" | "since"
): LogicDatabase => {
  const view = copyOf(source, [], "shell");
  const keptLog: TxRecord[] = [];
  for (const rec of source.txLog) {
    const include =
      mode === "as-of"
        ? visibleAsOf(rec.tx, txCutoff)
        : visibleSince(rec.tx, txCutoff);
    if (!include) {
      continue;
    }
    keptLog.push(rec);
    for (const datom of rec.txData) {
      const set = view.facts.get(datom.relation);
      if (set === undefined) {
        continue;
      }
      if (applyDatomAdded(datom.added)) {
        set.add(datom.tuple);
      } else {
        set.delete(datom.tuple);
      }
    }
  }
  view.txLog = keptLog;
  return view;
};

/** Constructs an isolated read-only `LogicDatabase` containing all facts present as of transaction `txCutoff` (inclusive). */
export const viewDatabaseAsOf = (
  database: LogicDatabase,
  txCutoff: number
): LogicDatabase => replayTemporalView(database, txCutoff, "as-of");

/** Constructs an isolated read-only `LogicDatabase` containing only facts asserted strictly after transaction `txCutoff`. */
export const viewDatabaseSince = (
  database: LogicDatabase,
  txCutoff: number
): LogicDatabase => replayTemporalView(database, txCutoff, "since");

/** Constructs an isolated read-only `LogicDatabase` containing only base facts (and `txLog` datoms) accepted by `predicate`. */
export const filterDatabase = <E, R>(
  database: LogicDatabase,
  predicate: (datom: FilterDatomInput) => Effect.Effect<boolean, E, R>
): Effect.Effect<LogicDatabase, E | LogicError, R> =>
  Effect.gen(function* () {
    const view = copyOf(database, [], "shell");
    const latestTx = new Map<
      string,
      { readonly meta?: Readonly<Record<string, unknown>>; readonly tx: number }
    >();
    for (const rec of database.txLog) {
      for (const datom of rec.txData) {
        const dk = `${datom.relation}\u0000${valueKey(datom.tuple)}`;
        if (datom.added) {
          latestTx.set(dk, {
            ...(rec.meta === undefined ? {} : { meta: rec.meta }),
            tx: rec.tx,
          });
        } else {
          latestTx.delete(dk);
        }
      }
    }
    for (const [relName, rows] of database.facts) {
      const filtered = new TupleSet();
      for (const tuple of rows.values()) {
        const info = latestTx.get(`${relName}\u0000${valueKey(tuple)}`);
        const input: FilterDatomInput = {
          ...(info?.meta === undefined ? {} : { meta: info?.meta }),
          relation: relName,
          tuple,
          ...(info?.tx === undefined ? {} : { tx: info?.tx }),
        };
        if (yield* predicate(input)) {
          filtered.add(tuple);
        }
      }
      view.facts.set(relName, filtered);
    }
    const filteredLog: TxRecord[] = [];
    for (const rec of database.txLog) {
      const kept: TxDatom[] = [];
      for (const datom of rec.txData) {
        const input: FilterDatomInput = {
          ...(rec.meta === undefined ? {} : { meta: rec.meta }),
          relation: datom.relation,
          tuple: datom.tuple,
          tx: datom.tx,
        };
        if (yield* predicate(input)) {
          kept.push(datom);
        }
      }
      filteredLog.push({ ...rec, txData: kept });
    }
    view.txLog = filteredLog;
    return view;
  });

const lookupByColumn = (
  database: LogicDatabase,
  rel: RelationInfo,
  colName: string,
  val: unknown
): readonly Tuple[] => {
  const idx = rel.columns.indexOf(colName);
  const rows = database.facts.get(rel.name);
  if (idx < 0 || rows === undefined) {
    return [];
  }
  return [...rows.lookup([idx], [val])];
};

const resolveDirectFk = (
  database: LogicDatabase,
  curRel: RelationInfo,
  curTuple: Tuple,
  colName: string
): ResolvedPullTargets | undefined => {
  const refs = curRel.references;
  if (refs === undefined) {
    return undefined;
  }
  const refSpec = refs[colName];
  if (refSpec === undefined) {
    return undefined;
  }
  const colIdx = curRel.columns.indexOf(colName);
  const dstRel = database.relations.get(refSpec[0]);
  if (colIdx < 0 || dstRel === undefined) {
    return undefined;
  }
  const matched = lookupByColumn(
    database,
    dstRel,
    refSpec[1],
    curTuple[colIdx]
  );
  const dstColIdx = dstRel.columns.indexOf(refSpec[1]);
  const isUniqueKey =
    dstRel.key?.length === 1 &&
    (dstRel.key as readonly number[])[0] === dstColIdx;
  return {
    many: !isUniqueKey,
    targets: matched.map((t) => ({ relation: dstRel, tuple: t })),
  };
};

const resolveBridgeFk = (
  database: LogicDatabase,
  curRel: RelationInfo,
  curTuple: Tuple,
  targetRel: RelationInfo,
  reverse: boolean
): ResolvedPullTargets | undefined => {
  const refs = targetRel.references;
  if (refs === undefined || targetRel.columns.length !== 2) {
    return undefined;
  }
  const c0 = targetRel.columns[0] as string;
  const c1 = targetRel.columns[1] as string;
  const r0 = refs[c0];
  const r1 = refs[c1];
  if (r0 === undefined || r1 === undefined) {
    return undefined;
  }
  const matchCol = reverse ? c1 : c0;
  const matchRef = reverse ? r1 : r0;
  const followIdx = reverse ? 0 : 1;
  const followRef = reverse ? r0 : r1;
  if (matchRef[0] !== curRel.name) {
    return undefined;
  }
  const curKeyIdx = curRel.columns.indexOf(matchRef[1]);
  const dstRel = database.relations.get(followRef[0]);
  if (curKeyIdx < 0 || dstRel === undefined) {
    return undefined;
  }
  const edges = lookupByColumn(
    database,
    targetRel,
    matchCol,
    curTuple[curKeyIdx]
  );
  const outTargets: PullTarget[] = [];
  for (const edge of edges) {
    const dstRows = lookupByColumn(
      database,
      dstRel,
      followRef[1],
      edge[followIdx]
    );
    for (const dt of dstRows) {
      outTargets.push({ relation: dstRel, tuple: dt });
    }
  }
  return { many: true, targets: outTargets };
};

const resolveIncomingFk = (
  database: LogicDatabase,
  curRel: RelationInfo,
  curTuple: Tuple,
  targetRel: RelationInfo
): ResolvedPullTargets | undefined => {
  const refs = targetRel.references ?? {};
  for (const [fkCol, fkTarget] of Object.entries(refs)) {
    if (fkTarget[0] !== curRel.name) {
      continue;
    }
    const curColIdx = curRel.columns.indexOf(fkTarget[1]);
    if (curColIdx < 0) {
      continue;
    }
    const matched = lookupByColumn(
      database,
      targetRel,
      fkCol,
      curTuple[curColIdx]
    );
    return {
      many: true,
      targets: matched.map((t) => ({ relation: targetRel, tuple: t })),
    };
  }
  for (const edge of discoverForeignKeys(database)) {
    if (edge.from !== targetRel.name || edge.to !== curRel.name) {
      continue;
    }
    const curColIdx = curRel.columns.indexOf(edge.toColumn);
    if (curColIdx < 0) {
      continue;
    }
    const matched = lookupByColumn(
      database,
      targetRel,
      edge.fromColumn,
      curTuple[curColIdx]
    );
    return {
      many: true,
      targets: matched.map((t) => ({ relation: targetRel, tuple: t })),
    };
  }
  return undefined;
};

const resolvePullRef = (
  database: LogicDatabase,
  curRel: RelationInfo,
  curTuple: Tuple,
  refName: string
): ResolvedPullTargets => {
  const reverse = isReverseRefName(refName);
  const targetName = reverse ? refName.slice(1) : refName;
  if (!reverse) {
    const direct = resolveDirectFk(database, curRel, curTuple, targetName);
    if (direct !== undefined) {
      return direct;
    }
  }
  const targetRel = database.relations.get(targetName);
  if (targetRel === undefined) {
    return { many: true, targets: [] };
  }
  const bridge = resolveBridgeFk(
    database,
    curRel,
    curTuple,
    targetRel,
    reverse
  );
  if (bridge !== undefined) {
    return bridge;
  }
  return (
    resolveIncomingFk(database, curRel, curTuple, targetRel) ?? {
      many: true,
      targets: [],
    }
  );
};

const applyPullAttrSpec = (
  frame: PullFrame,
  spec: Record<string, unknown>
): void => {
  const attrName = spec.attr;
  if (typeof attrName !== "string") {
    return;
  }
  const ci = frame.relation.columns.indexOf(attrName);
  const val = ci >= 0 ? frame.tuple[ci] : undefined;
  const outKey = typeof spec.as === "string" ? (spec.as as string) : attrName;
  if (val !== undefined) {
    frame.out[outKey] = val;
  } else if (spec.default !== undefined) {
    frame.out[outKey] = spec.default;
  }
};

const projectRefAttr = (
  targets: readonly PullTarget[],
  projAttr: string,
  many: boolean
): unknown => {
  const vals: unknown[] = [];
  for (const t of targets) {
    const ci = t.relation.columns.indexOf(projAttr);
    if (ci >= 0) {
      vals.push(t.tuple[ci]);
    }
  }
  return many ? vals : vals[0];
};

const pushPullSubframes = (
  frame: PullFrame,
  targets: readonly PullTarget[],
  subPattern: readonly unknown[],
  nextMaxDepth: number,
  many: boolean,
  outKey: string,
  stack: PullFrame[]
): void => {
  const childOutList: Record<string, unknown>[] = [];
  const nextFrames: PullFrame[] = [];
  for (const t of targets) {
    const tKey = `${t.relation.name}\u0000${valueKey(t.tuple)}`;
    if (
      !shouldRecursePull(
        frame.depth + 1,
        nextMaxDepth,
        frame.ancestors.has(tKey)
      )
    ) {
      continue;
    }
    const childOut: Record<string, unknown> = {};
    childOutList.push(childOut);
    const nextAncestors = new Set(frame.ancestors);
    nextAncestors.add(tKey);
    nextFrames.push({
      ancestors: nextAncestors,
      depth: frame.depth + 1,
      itemIndex: 0,
      maxDepth: nextMaxDepth,
      out: childOut,
      pattern: subPattern,
      relation: t.relation,
      tuple: t.tuple,
    });
  }
  if (many) {
    frame.out[outKey] = childOutList;
  } else if (childOutList.length > 0) {
    frame.out[outKey] = childOutList[0];
  }
  for (let ni = 0; ni < nextFrames.length; ni += 1) {
    stack.push(nextFrames.at(-1 - ni) as PullFrame);
  }
};

const applyPullRefSpec = (
  database: LogicDatabase,
  frame: PullFrame,
  spec: Record<string, unknown>,
  refName: string,
  stack: PullFrame[]
): void => {
  const reverse = isReverseRefName(refName);
  const outKey =
    typeof spec.as === "string"
      ? (spec.as as string)
      : reverse
        ? refName.slice(1)
        : refName;
  const resolved = resolvePullRef(
    database,
    frame.relation,
    frame.tuple,
    refName
  );
  const rawLimit = spec.limit;
  const takeCount =
    typeof rawLimit === "number"
      ? clampPullLimit(resolved.targets.length, rawLimit)
      : resolved.targets.length;
  const targets = resolved.targets.slice(0, takeCount);
  if (targets.length === 0) {
    if (spec.default !== undefined) {
      frame.out[outKey] = spec.default;
    } else if (resolved.many) {
      frame.out[outKey] = [];
    }
    return;
  }
  const projAttr = spec.attr;
  if (typeof projAttr === "string") {
    frame.out[outKey] = projectRefAttr(targets, projAttr, resolved.many);
    return;
  }
  const rawDepth = spec.depth;
  const subPattern = Array.isArray(spec.pattern)
    ? (spec.pattern as readonly unknown[])
    : rawDepth === "..." || typeof rawDepth === "number"
      ? frame.pattern
      : ["*"];
  const nextMaxDepth =
    rawDepth === "..."
      ? -1
      : typeof rawDepth === "number"
        ? rawDepth
        : frame.maxDepth;
  pushPullSubframes(
    frame,
    targets,
    subPattern,
    nextMaxDepth,
    resolved.many,
    outKey,
    stack
  );
};

const stepPullItem = (
  database: LogicDatabase,
  frame: PullFrame,
  item: unknown,
  stack: PullFrame[]
): void => {
  if (item === "*") {
    for (let ci = 0; ci < frame.relation.columns.length; ci += 1) {
      frame.out[frame.relation.columns[ci] as string] = frame.tuple[ci];
    }
    return;
  }
  if (typeof item === "string") {
    const ci = frame.relation.columns.indexOf(item);
    if (ci >= 0) {
      frame.out[item] = frame.tuple[ci];
    }
    return;
  }
  if (!isPlainObject(item)) {
    return;
  }
  const refName = item.ref;
  if (refName === undefined) {
    applyPullAttrSpec(frame, item);
    return;
  }
  if (typeof refName === "string") {
    applyPullRefSpec(database, frame, item, refName, stack);
  }
};

/** Declaratively projects a nested hierarchical JSON document from `database` starting at `(relationName, keyValue)` using an explicit-stack state machine with forward/reverse references, `:as`/`:default`/`:limit`, and cycle-safe `...` recursion. */
export const pullFromDatabase = (
  database: LogicDatabase,
  relationName: string,
  keyValue: unknown,
  pattern: readonly unknown[]
): Effect.Effect<Record<string, unknown> | null, LogicError> =>
  Effect.gen(function* () {
    const rel = database.relations.get(relationName);
    if (rel === undefined) {
      return yield* dbApiError("db/pull", "unknown relation", relationName);
    }
    const rows = database.facts.get(relationName);
    if (rows === undefined) {
      return null;
    }
    const keyCols = rel.key ?? [0];
    const lookupPos =
      keyCols.length > 1 && Array.isArray(keyValue)
        ? keyCols
        : [keyCols[0] as number];
    const lookupVals =
      keyCols.length > 1 && Array.isArray(keyValue)
        ? (keyValue as readonly unknown[])
        : [keyValue];
    const matches = [...rows.lookup(lookupPos, lookupVals)];
    if (matches.length === 0) {
      return null;
    }
    const rootTuple = matches[0] as Tuple;
    const rootOut: Record<string, unknown> = {};
    const rootKey = `${relationName}\u0000${valueKey(rootTuple)}`;
    const stack: PullFrame[] = [
      {
        ancestors: new Set([rootKey]),
        depth: 0,
        itemIndex: 0,
        maxDepth: -1,
        out: rootOut,
        pattern,
        relation: rel,
        tuple: rootTuple,
      },
    ];
    while (stack.length > 0) {
      const frame = stack.at(-1) as PullFrame;
      if (frame.itemIndex >= frame.pattern.length) {
        stack.pop();
        continue;
      }
      const item = frame.pattern[frame.itemIndex];
      frame.itemIndex += 1;
      stepPullItem(database, frame, item, stack);
    }
    return rootOut;
  });

/** Formats a structured database API error message for `db/*` operations. */
export const dbApiError = (
  op: string,
  kind: string,
  detail: string
): Effect.Effect<never, LogicError> =>
  logicError(`${op} database error (${kind}): ${detail}.`);

const unknownRelationError = (
  op: string,
  relationName: string
): Effect.Effect<never, LogicError> =>
  dbApiError(op, "unknown relation", relationName);

export const tupleToRow = (
  relation: RelationInfo,
  tuple: Tuple
): Record<string, unknown> => {
  const row: Record<string, unknown> = {};
  for (let i = 0; i < relation.columns.length; i += 1) {
    1;
    const col = relation.columns[i];
    if (col !== undefined) {
      row[col] = tuple[i];
    }
  }
  return row;
};

const valueKindOf = (val: unknown): string => {
  if (val === null) {
    return "null";
  }
  if (Array.isArray(val)) {
    return "array";
  }
  return typeof val;
};

const recordPayloadShape = (
  val: unknown,
  prefix: string,
  depth: number,
  fieldTypes: Map<string, Set<string>>
): void => {
  if (depth > 2 || !isPlainObject(val)) {
    return;
  }
  for (const [k, v] of Object.entries(val)) {
    const path = prefix === "" ? k : `${prefix}.${k}`;
    let types = fieldTypes.get(path);
    if (types === undefined) {
      types = new Set<string>();
      fieldTypes.set(path, types);
    }
    types.add(valueKindOf(v));
    if (isPlainObject(v) && depth < 2) {
      recordPayloadShape(v, path, depth + 1, fieldTypes);
    }
  }
};

const recordTupleColumnStats = (
  tuple: Tuple,
  colCount: number,
  colTypes: Set<string>[],
  colPayloads: Map<string, Set<string>>[],
  colMins: (number | undefined)[],
  colMaxs: (number | undefined)[]
): void => {
  for (let j = 0; j < colCount; j += 1) {
    1;
    const v = tuple[j];
    const ts = colTypes[j];
    if (ts !== undefined) {
      ts.add(valueKindOf(v));
    }
    const pm = colPayloads[j];
    if (pm !== undefined && isPlainObject(v)) {
      recordPayloadShape(v, "", 0, pm);
    }
    if (typeof v === "number" && Number.isFinite(v)) {
      const curMin = colMins[j];
      const curMax = colMaxs[j];
      if (curMin === undefined || v < curMin) {
        colMins[j] = v;
      }
      if (curMax === undefined || v > curMax) {
        colMaxs[j] = v;
      }
    }
  }
};

const summarizePayloadFieldMap = (
  pm: Map<string, Set<string>>
): Readonly<Record<string, readonly string[]>> => {
  const rec: Record<string, readonly string[]> = {};
  for (const fp of Array.from(pm.keys()).sort()) {
    const ft = pm.get(fp);
    if (ft !== undefined) {
      rec[fp] = Array.from(ft).sort();
    }
  }
  return rec;
};

const summarizeRelationColumns = (
  columns: readonly string[],
  colTypes: readonly Set<string>[],
  colPayloads: readonly Map<string, Set<string>>[],
  colMins: readonly (number | undefined)[],
  colMaxs: readonly (number | undefined)[]
): {
  readonly numericBounds: Record<string, NumericBound>;
  readonly observedTypes: Record<string, readonly string[]>;
  readonly payloadFields: Record<
    string,
    Readonly<Record<string, readonly string[]>>
  >;
} => {
  const observedTypes: Record<string, readonly string[]> = {};
  const payloadFields: Record<
    string,
    Readonly<Record<string, readonly string[]>>
  > = {};
  const numericBounds: Record<string, NumericBound> = {};
  for (let k = 0; k < columns.length; k += 1) {
    1;
    const colName = columns[k];
    if (colName !== undefined) {
      const ts = colTypes[k];
      observedTypes[colName] = ts === undefined ? [] : Array.from(ts).sort();
      const pm = colPayloads[k];
      if (pm !== undefined && pm.size > 0) {
        payloadFields[colName] = summarizePayloadFieldMap(pm);
      }
      const mn = colMins[k];
      const mx = colMaxs[k];
      if (mn !== undefined && mx !== undefined) {
        numericBounds[colName] = { max: mx, min: mn };
      }
    }
  }
  return { numericBounds, observedTypes, payloadFields };
};

const calmSummaryFor = (
  calm: CalmAnalysis,
  relationName: string
): RelationCalmSummary => ({
  confluent: calm.confluentRelations.includes(relationName),
  effectTier: calm.effectTiers[relationName] ?? "cartesian",
});

const describeOneRelation = (
  database: LogicDatabase,
  relation: RelationInfo,
  options: DescribeRelationOptions,
  calm: CalmAnalysis
): RelationDescription => {
  const set = database.facts.get(relation.name);
  const rows = set === undefined ? [] : Array.from(set.values());
  const totalRows = rows.length;
  const cursor = Math.max(0, options.cursor ?? 0);
  const limit = options.limit ?? 200;
  const sampledRows = clampDescribeCount(totalRows, cursor, limit);
  const truncated = cursor + sampledRows < totalRows;
  const nextCursor = truncated ? cursor + sampledRows : null;
  const colTypes: Set<string>[] = [];
  const colPayloads: Map<string, Set<string>>[] = [];
  const colMins: (number | undefined)[] = [];
  const colMaxs: (number | undefined)[] = [];
  for (const _col of relation.columns) {
    colTypes.push(new Set<string>());
    colPayloads.push(new Map<string, Set<string>>());
    colMins.push(undefined);
    colMaxs.push(undefined);
  }
  const samples: Record<string, unknown>[] = [];
  const end = cursor + sampledRows;
  for (let idx = cursor; idx < end; idx += 1) {
    1;
    const tuple = rows[idx];
    if (tuple !== undefined) {
      if (options.includeSamples === true) {
        samples.push(tupleToRow(relation, tuple));
      }
      recordTupleColumnStats(
        tuple,
        relation.columns.length,
        colTypes,
        colPayloads,
        colMins,
        colMaxs
      );
    }
  }
  const colStats = summarizeRelationColumns(
    relation.columns,
    colTypes,
    colPayloads,
    colMins,
    colMaxs
  );
  return {
    calm: calmSummaryFor(calm, relation.name),
    columns: Array.from(relation.columns),
    cursor,
    nextCursor,
    numericBounds: colStats.numericBounds,
    observedTypes: colStats.observedTypes,
    payloadFields: colStats.payloadFields,
    relation: relation.name,
    sampledRows,
    ...(options.includeSamples === true ? { samples } : {}),
    totalRows,
    truncated,
  };
};

/** Introspects observed types, nested JSON payload fields, numeric bounds, CALM stratification, and optional sample rows for one relation or all declared relations, respecting the active database view (`db/filter`, `db/as-of`, `assuming`). */
export const describeRelation = (
  database: LogicDatabase,
  relationName?: string,
  options: DescribeRelationOptions = {}
): Effect.Effect<
  RelationDescription | readonly RelationDescription[],
  LogicError
> =>
  Effect.gen(function* () {
    const calm = analyzeCalm(database);
    if (relationName === undefined) {
      const names = Array.from(database.relations.keys()).sort();
      const out: RelationDescription[] = [];
      for (const n of names) {
        const rel = database.relations.get(n);
        if (rel !== undefined) {
          out.push(describeOneRelation(database, rel, options, calm));
        }
      }
      return out;
    }
    const relation = database.relations.get(relationName);
    if (relation === undefined) {
      return yield* unknownRelationError("db/describe", relationName);
    }
    return describeOneRelation(database, relation, options, calm);
  });

const formatObservedClause = (literals: readonly Literal[]): string =>
  literals.length === 1
    ? show(literals[0])
    : literals.map((lit) => show(lit)).join(" & ");

const collectCartesianWarnings = (
  literals: readonly Literal[],
  bindsIn: readonly string[],
  clauseText: string,
  warnings: QueryStatsWarning[]
): void => {
  if (bindsIn.length === 0) {
    return;
  }
  const known = new Set<string>(bindsIn);
  for (const lit of literals) {
    if (lit instanceof Atom) {
      const litVars = termVariables(lit);
      const sharesVar = litVars.some((v) => known.has(v));
      if (!sharesVar && litVars.length > 0) {
        const label = literals.length === 1 ? clauseText : show(lit);
        warnings.push({
          clause: label,
          kind: "unbound-vars",
          message: cartesianProductWarningMsg(label),
        });
      }
      for (const v of litVars) {
        known.add(v);
      }
    }
  }
};

const finalizeObservedBody = (
  rec: ObservedBody,
  clauses: ClauseStats[],
  warnings: QueryStatsWarning[]
): void => {
  let pos = 0;
  while (pos < rec.body.length) {
    const step = rec.steps.get(pos);
    if (step === undefined) {
      const lit = rec.body[pos] as Literal;
      clauses.push({
        bindsIn: [],
        bindsOut: [],
        clause: show(lit),
        expansion: 0,
        ms: 0,
        rowsIn: 0,
        rowsOut: 0,
      });
      pos += 1;
      continue;
    }
    const bindsIn = [...step.bindsIn].sort();
    const bindsOut = [...step.bindsOut].sort();
    const clauseText = formatObservedClause(step.literals);
    const expansion = step.rowsIn === 0 ? 0 : step.rowsOut / step.rowsIn;
    collectCartesianWarnings(step.literals, bindsIn, clauseText, warnings);
    clauses.push({
      bindsIn,
      bindsOut,
      clause: clauseText,
      expansion,
      ms: step.ms,
      rowsIn: step.rowsIn,
      rowsOut: step.rowsOut,
    });
    pos = Math.max(pos + 1, step.end);
  }
};

/** Creates a `QueryObserver` that attaches directly to `runQueryBodies`/`flow` so `query(..., { stats: true })` executes the exact optimized query plan (magic sets, Generic Join, IEJoin, SortedColumnIndex, and spilled spine pushdown) while collecting per-clause stats and Cartesian-join warnings. */
export const createQueryStatsObserver = (): QueryStatsCollector => {
  const tStart = performance.now();
  let observedBodies: ObservedBody[] = [];
  return {
    beginBody: (body: readonly Literal[]) =>
      observedBodies.push({ body, steps: new Map<number, ObservedStepAcc>() }),
    finish: (resultCount: number) => {
      const clauses: ClauseStats[] = [];
      const warnings: QueryStatsWarning[] = [];
      for (const rec of observedBodies) {
        finalizeObservedBody(rec, clauses, warnings);
      }
      const totalMs = performance.now() - tStart;
      const topExpansions = [...clauses]
        .sort((a, b) => b.expansion - a.expansion)
        .slice(0, 5);
      return { clauses, resultCount, topExpansions, totalMs, warnings };
    },
    onStep: (
      at: number,
      end: number,
      literals: readonly Literal[],
      rowsIn: number,
      bindsIn: readonly string[],
      rowsOut: number,
      bindsOut: readonly string[],
      ms: number
    ) => {
      const curBody = observedBodies.at(-1);
      if (curBody === undefined) {
        return;
      }
      let acc = curBody.steps.get(at);
      if (acc === undefined) {
        acc = {
          bindsIn: new Set<string>(),
          bindsOut: new Set<string>(),
          end,
          literals,
          ms: 0,
          rowsIn: 0,
          rowsOut: 0,
        };
        curBody.steps.set(at, acc);
      }
      acc.rowsIn += rowsIn;
      acc.rowsOut += rowsOut;
      acc.ms += ms;
      for (const b of bindsIn) {
        acc.bindsIn.add(b);
      }
      for (const b of bindsOut) {
        acc.bindsOut.add(b);
      }
    },
    reset: () => {
      observedBodies = [];
    },
  };
};
