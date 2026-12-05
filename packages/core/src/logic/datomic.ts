// Generated from specs/datomic.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Datomic & DataScript-inspired capabilities for Lion: declarative explicit-stack `pull`, temporal views (`as-of` / `since`), composable `filter` views, queryable transaction log/history, and opt-in per-clause `query-stats` profiling.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { type LogicError, logicError, producedNonData } from "@/errors/evaluation";
import type { CompiledQuery } from "@/logic/compile";
import { ensureSpinesHydrated, LogicDatabase, reading, type TxDatom, type TxRecord } from "@/logic/database";
import { dbApiError } from "@/logic/fts";
import { each, type LogicEffect, type Tuple, TupleSet, type Vars } from "@/logic/model";
import { discoverForeignKeys } from "@/logic/ontology";
import { clampPullLimit, isReverseRefName, shouldRecursePull } from "@/logic/pull-kernel";
import { applyDatomAdded, txInRange, visibleAsOf, visibleSince } from "@/logic/temporal-view-kernel";
import { Atom, isGroundValue, isPlainObject, type RelationInfo, show, termVariables, valueKey } from "@/logic/terms";
import type { LionEnvironmentService } from "@/services/evaluation";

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

export interface FilterDatomInput {
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly relation: string;
  readonly tuple: Tuple;
  readonly tx?: number;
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
export const txRangeOf = (database: LogicDatabase, startTx?: number, endTx?: number): readonly TxRecord[] => {
  const out: TxRecord[] = [];
  for (const rec of database.txLog) {
    if (txInRange(rec.tx, startTx, endTx)) {
      {
        out.push(rec);
      }
    }
  }
  return out;
};

/** Returns the datoms recorded for transaction `tx`, or an empty array if not found. */
export const txDataOf = (database: LogicDatabase, tx: number): readonly TxDatom[] => {
  for (const rec of database.txLog) {
    if (rec.tx === tx) {
      {
        return rec.txData;
      }
    }
  }
  return [];
};

/** Returns the full chronological sequence of historical datoms across all transactions, optionally filtered by `relationName`. */
export const historyOf = (database: LogicDatabase, relationName?: string): readonly TxDatom[] => {
  const out: TxDatom[] = [];
  for (const rec of database.txLog) {
    for (const datom of rec.txData) {
      if ((relationName === undefined) || (datom.relation === relationName)) {
        {
          out.push(datom);
        }
      }
    }
  }
  return out;
};

const buildShellDatabase = (source: LogicDatabase): LogicDatabase => {
  const view = new LogicDatabase({ "goalDirected": source.goalDirected });
  for (const [name, rel] of source.relations) {
    view.relations.set(name, rel);
    view.facts.set(name, new TupleSet());
  }
  for (const [name, sch] of source.schemas) {
    view.schemas.set(name, sch);
  }
  for (const [name, def] of source.definitions) {
    view.definitions.set(name, def);
  }
  view.rules = [...(source.rules)];
  view.excisions = [...(source.excisions)];
  view.nextTxId = source.nextTxId;
  return view;
};

const replayTemporalView = (source: LogicDatabase, txCutoff: number, mode: "as-of" | "since"): LogicDatabase => {
  const view = buildShellDatabase(source);
  const keptLog: TxRecord[] = [];
  for (const rec of source.txLog) {
    const include = mode === "as-of" ? visibleAsOf(rec.tx, txCutoff) : visibleSince(rec.tx, txCutoff);
    if (!(include)) {
      {
        continue;
      }
    }
    keptLog.push(rec);
    for (const datom of rec.txData) {
      const set = view.facts.get(datom.relation);
      if (set === undefined) {
        {
          continue;
        }
      }
      if (applyDatomAdded(datom.added)) {
        {
          set.add(datom.tuple);
        }
      } else {
        {
          set.delete(datom.tuple);
        }
      }
    }
  }
  view.txLog = keptLog;
  return view;
};

/** Constructs an isolated read-only `LogicDatabase` containing all facts present as of transaction `txCutoff` (inclusive). */
export const viewDatabaseAsOf = (database: LogicDatabase, txCutoff: number): LogicDatabase =>
  replayTemporalView(database, txCutoff, "as-of");

/** Constructs an isolated read-only `LogicDatabase` containing only facts asserted strictly after transaction `txCutoff`. */
export const viewDatabaseSince = (database: LogicDatabase, txCutoff: number): LogicDatabase =>
  replayTemporalView(database, txCutoff, "since");

/** Constructs an isolated read-only `LogicDatabase` containing only base facts (and `txLog` datoms) accepted by `predicate`. */
export const filterDatabase = <E, R>(database: LogicDatabase, predicate: (datom: FilterDatomInput) => Effect.Effect<boolean, E, R>): Effect.Effect<LogicDatabase, E | LogicError, R> =>
  Effect.gen(function* () {
  yield* ensureSpinesHydrated(database);
  const view = buildShellDatabase(database);
  const latestTx = new Map<string, { readonly meta?: Readonly<Record<string, unknown>>; readonly tx: number }>();
  for (const rec of database.txLog) {
    for (const datom of rec.txData) {
      const dk = `${datom.relation}\u0000${valueKey(datom.tuple)}`;
      if (datom.added) {
        {
          latestTx.set(dk, { ...(rec.meta === undefined ? {} : { "meta": rec.meta }), "tx": rec.tx });
        }
      } else {
        {
          latestTx.delete(dk);
        }
      }
    }
  }
  for (const [relName, rows] of database.facts) {
    const filtered = new TupleSet();
    for (const tuple of rows.values()) {
      const info = latestTx.get(`${relName}\u0000${valueKey(tuple)}`);
      const input: FilterDatomInput = { ...(info?.meta === undefined ? {} : { "meta": info?.meta }), "relation": relName, tuple, ...(info?.tx === undefined ? {} : { "tx": info?.tx }) };
      if (yield* predicate(input)) {
        {
          filtered.add(tuple);
        }
      }
    }
    view.facts.set(relName, filtered);
  }
  const filteredLog: TxRecord[] = [];
  for (const rec of database.txLog) {
    const kept: TxDatom[] = [];
    for (const datom of rec.txData) {
      const input: FilterDatomInput = { ...(rec.meta === undefined ? {} : { "meta": rec.meta }), "relation": datom.relation, "tuple": datom.tuple, "tx": datom.tx };
      if (yield* predicate(input)) {
        {
          kept.push(datom);
        }
      }
    }
    filteredLog.push({ ...(rec), "txData": kept });
  }
  view.txLog = filteredLog;
  return view;
});

const lookupByColumn = (database: LogicDatabase, rel: RelationInfo, colName: string, val: unknown): readonly Tuple[] => {
  const idx = rel.columns.indexOf(colName);
  const rows = database.facts.get(rel.name);
  if ((idx < 0) || (rows === undefined)) {
    {
      return [];
    }
  }
  return [...(rows.lookup([idx], [val]))];
};

const resolveDirectFk = (database: LogicDatabase, curRel: RelationInfo, curTuple: Tuple, colName: string): ResolvedPullTargets | undefined => {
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
  if ((colIdx < 0) || (dstRel === undefined)) {
    return undefined;
  }
  const matched = lookupByColumn(database, dstRel, refSpec[1], curTuple[colIdx]);
  const dstColIdx = dstRel.columns.indexOf(refSpec[1]);
  const isUniqueKey = (dstRel.key?.length === 1) && (((dstRel.key as readonly number[]))[0] === dstColIdx);
  return { "many": !(isUniqueKey), "targets": matched.map(((t) => ({ "relation": dstRel, "tuple": t }))) };
};

const resolveBridgeFk = (database: LogicDatabase, curRel: RelationInfo, curTuple: Tuple, targetRel: RelationInfo, reverse: boolean): ResolvedPullTargets | undefined => {
  const refs = targetRel.references;
  if ((refs === undefined) || (targetRel.columns.length !== 2)) {
    return undefined;
  }
  const c0 = targetRel.columns[0] as string;
  const c1 = targetRel.columns[1] as string;
  const r0 = refs[c0];
  const r1 = refs[c1];
  if ((r0 === undefined) || (r1 === undefined)) {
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
  if ((curKeyIdx < 0) || (dstRel === undefined)) {
    return undefined;
  }
  const edges = lookupByColumn(database, targetRel, matchCol, curTuple[curKeyIdx]);
  const outTargets: PullTarget[] = [];
  for (const edge of edges) {
    const dstRows = lookupByColumn(database, dstRel, followRef[1], edge[followIdx]);
    for (const dt of dstRows) {
      outTargets.push({ "relation": dstRel, "tuple": dt });
    }
  }
  return { "many": true, "targets": outTargets };
};

const resolveIncomingFk = (database: LogicDatabase, curRel: RelationInfo, curTuple: Tuple, targetRel: RelationInfo): ResolvedPullTargets | undefined => {
  const refs = targetRel.references ?? {  };
  for (const [fkCol, fkTarget] of Object.entries(refs)) {
    if (fkTarget[0] !== curRel.name) {
      continue;
    }
    const curColIdx = curRel.columns.indexOf(fkTarget[1]);
    if (curColIdx < 0) {
      continue;
    }
    const matched = lookupByColumn(database, targetRel, fkCol, curTuple[curColIdx]);
    return { "many": true, "targets": matched.map(((t) => ({ "relation": targetRel, "tuple": t }))) };
  }
  for (const edge of discoverForeignKeys(database)) {
    if ((edge.from !== targetRel.name) || (edge.to !== curRel.name)) {
      continue;
    }
    const curColIdx = curRel.columns.indexOf(edge.toColumn);
    if (curColIdx < 0) {
      continue;
    }
    const matched = lookupByColumn(database, targetRel, edge.fromColumn, curTuple[curColIdx]);
    return { "many": true, "targets": matched.map(((t) => ({ "relation": targetRel, "tuple": t }))) };
  }
  return undefined;
};

const resolvePullRef = (database: LogicDatabase, curRel: RelationInfo, curTuple: Tuple, refName: string): ResolvedPullTargets => {
  const reverse = isReverseRefName(refName);
  const targetName = reverse ? refName.slice(1) : refName;
  if (!(reverse)) {
    {
      const direct = resolveDirectFk(database, curRel, curTuple, targetName);
      if (direct !== undefined) {
        return direct;
      }
    }
  }
  const targetRel = database.relations.get(targetName);
  if (targetRel === undefined) {
    return { "many": true, "targets": [] };
  }
  const bridge = resolveBridgeFk(database, curRel, curTuple, targetRel, reverse);
  if (bridge !== undefined) {
    return bridge;
  }
  return resolveIncomingFk(database, curRel, curTuple, targetRel) ?? { "many": true, "targets": [] };
};

const applyPullAttrSpec = (frame: PullFrame, spec: Record<string, unknown>): void => {
  const attrName = spec.attr;
  if ((typeof attrName) !== "string") {
    return;
  }
  const ci = frame.relation.columns.indexOf(attrName);
  const val = ci >= 0 ? frame.tuple[ci] : undefined;
  const outKey = (typeof spec.as) === "string" ? (spec.as as string) : attrName;
  if (val !== undefined) {
    frame.out[outKey] = val;
  } else if (spec.default !== undefined) {
    frame.out[outKey] = spec.default;
  }
};

const projectRefAttr = (targets: readonly PullTarget[], projAttr: string, many: boolean): unknown => {
  const vals: unknown[] = [];
  for (const t of targets) {
    const ci = t.relation.columns.indexOf(projAttr);
    if (ci >= 0) {
      vals.push(t.tuple[ci]);
    }
  }
  return many ? vals : vals[0];
};

const pushPullSubframes = (frame: PullFrame, targets: readonly PullTarget[], subPattern: readonly unknown[], nextMaxDepth: number, many: boolean, outKey: string, stack: PullFrame[]): void => {
  const childOutList: Record<string, unknown>[] = [];
  const nextFrames: PullFrame[] = [];
  for (const t of targets) {
    const tKey = `${t.relation.name}\u0000${valueKey(t.tuple)}`;
    if (!(shouldRecursePull((frame.depth + 1), nextMaxDepth, frame.ancestors.has(tKey)))) {
      continue;
    }
    const childOut: Record<string, unknown> = {  };
    childOutList.push(childOut);
    const nextAncestors = new Set(frame.ancestors);
    nextAncestors.add(tKey);
    nextFrames.push({ "ancestors": nextAncestors, "depth": (frame.depth + 1), "itemIndex": 0, "maxDepth": nextMaxDepth, "out": childOut, "pattern": subPattern, "relation": t.relation, "tuple": t.tuple });
  }
  if (many) {
    frame.out[outKey] = childOutList;
  } else if (childOutList.length > 0) {
    frame.out[outKey] = childOutList[0];
  }
  for (let ni = 0; ni < nextFrames.length; ni += 1) {
    stack.push((nextFrames[((nextFrames.length - 1) - ni)] as PullFrame));
  }
};

const applyPullRefSpec = (database: LogicDatabase, frame: PullFrame, spec: Record<string, unknown>, refName: string, stack: PullFrame[]): void => {
  const reverse = isReverseRefName(refName);
  const outKey = (typeof spec.as) === "string" ? (spec.as as string) : (reverse ? refName.slice(1) : refName);
  const resolved = resolvePullRef(database, frame.relation, frame.tuple, refName);
  const rawLimit = spec.limit;
  const takeCount = (typeof rawLimit) === "number" ? clampPullLimit(resolved.targets.length, rawLimit) : resolved.targets.length;
  const targets = resolved.targets.slice(0, takeCount);
  if (targets.length === 0) {
    {
      if (spec.default !== undefined) {
        frame.out[outKey] = spec.default;
      } else if (resolved.many) {
        frame.out[outKey] = [];
      }
      return;
    }
  }
  const projAttr = spec.attr;
  if ((typeof projAttr) === "string") {
    {
      frame.out[outKey] = projectRefAttr(targets, projAttr, resolved.many);
      return;
    }
  }
  const rawDepth = spec.depth;
  const subPattern = Array.isArray(spec.pattern) ? (spec.pattern as readonly unknown[]) : ((rawDepth === "...") || ((typeof rawDepth) === "number") ? frame.pattern : ["*"]);
  const nextMaxDepth = rawDepth === "..." ? -1 : ((typeof rawDepth) === "number" ? rawDepth : frame.maxDepth);
  pushPullSubframes(frame, targets, subPattern, nextMaxDepth, resolved.many, outKey, stack);
};

const stepPullItem = (database: LogicDatabase, frame: PullFrame, item: unknown, stack: PullFrame[]): void => {
  if (item === "*") {
    {
      for (let ci = 0; ci < frame.relation.columns.length; ci += 1) {
        frame.out[(frame.relation.columns[ci] as string)] = frame.tuple[ci];
      }
      return;
    }
  }
  if ((typeof item) === "string") {
    {
      const ci = frame.relation.columns.indexOf(item);
      if (ci >= 0) {
        frame.out[item] = frame.tuple[ci];
      }
      return;
    }
  }
  if (!(isPlainObject(item))) {
    return;
  }
  const refName = item.ref;
  if (refName === undefined) {
    {
      applyPullAttrSpec(frame, item);
      return;
    }
  }
  if ((typeof refName) === "string") {
    applyPullRefSpec(database, frame, item, refName, stack);
  }
};

/** Declaratively projects a nested hierarchical JSON document from `database` starting at `(relationName, keyValue)` using an explicit-stack state machine with forward/reverse references, `:as`/`:default`/`:limit`, and cycle-safe `...` recursion. */
export const pullFromDatabase = (database: LogicDatabase, relationName: string, keyValue: unknown, pattern: readonly unknown[]): Effect.Effect<Record<string, unknown> | null, LogicError> =>
  Effect.gen(function* () {
  yield* ensureSpinesHydrated(database);
  const rel = database.relations.get(relationName);
  if (rel === undefined) {
    {
      return yield* dbApiError("db/pull", "unknown relation", relationName);
    }
  }
  const rows = database.facts.get(relationName);
  if (rows === undefined) {
    {
      return null;
    }
  }
  const keyCols = rel.key ?? [0];
  const lookupPos = (keyCols.length > 1) && Array.isArray(keyValue) ? keyCols : [(keyCols[0] as number)];
  const lookupVals = (keyCols.length > 1) && Array.isArray(keyValue) ? (keyValue as readonly unknown[]) : [keyValue];
  const matches = [...(rows.lookup(lookupPos, lookupVals))];
  if (matches.length === 0) {
    {
      return null;
    }
  }
  const rootTuple = matches[0] as Tuple;
  const rootOut: Record<string, unknown> = {  };
  const rootKey = `${relationName}\u0000${valueKey(rootTuple)}`;
  const stack: PullFrame[] = [{ "ancestors": new Set([rootKey]), "depth": 0, "itemIndex": 0, "maxDepth": -1, "out": rootOut, pattern, "relation": rel, "tuple": rootTuple }];
  while (stack.length > 0) {
    const frame = stack[(stack.length - 1)] as PullFrame;
    if (frame.itemIndex >= frame.pattern.length) {
      {
        stack.pop();
        continue;
      }
    }
    const item = frame.pattern[frame.itemIndex];
    frame.itemIndex = frame.itemIndex + 1;
    stepPullItem(database, frame, item, stack);
  }
  return rootOut;
});

const boundVarNames = (answers: readonly Vars[]): readonly string[] => {
  const names = new Set<string>();
  if (answers.length > 0) {
    {
      const first = answers[0] as Vars;
      for (const k of first.keys()) {
        names.add(k);
      }
    }
  }
  return ([...(names)]).sort();
};

/** Executes a compiled query while collecting opt-in per-clause cardinality, timing, binding flow, and unbound-variable expansion warnings. */
export const queryDatabaseWithStats = (database: LogicDatabase, compiled: CompiledQuery): LogicEffect<{ readonly rows: readonly Record<string, unknown>[]; readonly stats: QueryStatsReport }> =>
  reading(database, ((model) => Effect.gen(function* () {
  const tStart = performance.now();
  const clauses: ClauseStats[] = [];
  const warnings: QueryStatsWarning[] = [];
  const distinctRows = new Map<string, Record<string, unknown>>();
  for (const body of compiled.bodies) {
    let current: Vars[] = [new Map<string, unknown>()];
    for (const lit of body) {
      const rowsIn = current.length;
      const bindsIn = boundVarNames(current);
      const cStart = performance.now();
      const next: Vars[] = [];
      for (const vars of current) {
        yield* each(model, [lit], ((batch) => Effect.sync((() => {
  for (const ans of batch) {
    next.push(ans);
  }
}))), vars);
      }
      const ms = performance.now() - cStart;
      const rowsOut = next.length;
      const bindsOut = boundVarNames(next);
      const expansion = rowsIn === 0 ? 0 : (rowsOut / rowsIn);
      const clauseText = show(lit);
      if ((lit instanceof Atom) && (bindsIn.length > 0)) {
        {
          const litVars = termVariables(lit);
          const sharesVar = litVars.some(((v) => bindsIn.includes(v)));
          if (!(sharesVar) && (litVars.length > 0)) {
            {
              warnings.push({ "clause": clauseText, "kind": "unbound-vars", "message": `Clause ${clauseText} shares no bound variables with prior clauses, causing a Cartesian product.` });
            }
          }
        }
      }
      clauses.push({ bindsIn, bindsOut, "clause": clauseText, expansion, ms, rowsIn, rowsOut });
      current = next;
    }
    for (const vars of current) {
      const row = Object.fromEntries(compiled.outputs.flatMap(((name) => vars.has(name) ? [[name, vars.get(name)]] : [])));
      if (!(isGroundValue(row))) {
        {
          return yield* logicError(producedNonData("The query", row));
        }
      }
      distinctRows.set(valueKey(row), row);
    }
  }
  const rows = [...(distinctRows.values())];
  const totalMs = performance.now() - tStart;
  const topExpansions = (([...(clauses)]).sort(((a, b) => b.expansion - a.expansion))).slice(0, 5);
  return { rows, "stats": { clauses, "resultCount": rows.length, topExpansions, totalMs, warnings } };
})));
