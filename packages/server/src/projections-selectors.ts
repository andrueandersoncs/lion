/**
 * Selector evaluation and deterministic entity fact materialization helpers for
 * watermark-gated durable reactive projections backed by `@lionlang/core`'s
 * `DatalogEngine`.
 */

import {
  createFuel,
  createKernel,
  type DatalogEngine,
  encodeWire,
  type GroundAtom,
  isDataVal,
  KernelState,
  keyCmp,
  type RuntimeVal,
  ratToString,
  runEval,
  type Val,
} from "@lionlang/core";
import {
  DEFAULT_TYPE_FIELD,
  DEFAULT_TYPE_RELATION,
  type MaterializedEntityFact,
  type ProjectionDatom,
  type ProjectionSelector,
} from "./projections-types.ts";
import { DEFAULT_FUEL_BUDGET, READ_ONLY_CAPS } from "./session-helpers.ts";
import { liftWireExpr } from "./wire.ts";

export * from "./projections-types.ts";

interface DatomScanSets {
  readonly retractedRels: Map<string, Set<string>>;
  readonly touchedAll: Set<string>;
  readonly touchedByRelOrField: Set<string>;
  readonly touchedKindChange: Set<string>;
}

const valToScalarId = (val: Val | undefined): string | undefined => {
  if (val === undefined) {
    return undefined;
  }
  switch (val.tag) {
    case "str":
      return val.value;
    case "rat":
      return ratToString(val.value);
    case "bool":
      return String(val.value);
    default:
      return undefined;
  }
};

const entityIdFromTuple = (
  tuple: readonly Val[],
  entityColumn: number
): string | undefined =>
  entityColumn >= 0 && entityColumn < tuple.length
    ? valToScalarId(tuple[entityColumn])
    : undefined;

const normalizeKinds = (
  kind: string | readonly string[] | undefined
): ReadonlySet<string> | undefined =>
  kind === undefined
    ? undefined
    : new Set(typeof kind === "string" ? [kind] : kind);

const collectAstStrings = (node: unknown, out: Set<string>): void => {
  if (typeof node === "string") {
    out.add(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectAstStrings(item, out);
    }
    return;
  }
  if (typeof node === "object" && node !== null) {
    for (const value of Object.values(node)) {
      collectAstStrings(value, out);
    }
  }
};

const extractActiveBaseAtoms = (db: DatalogEngine): readonly GroundAtom[] => {
  const snap = db.evaluateWFS();
  const atoms: GroundAtom[] = [];
  for (const [k, w] of db.baseFacts) {
    if (w <= 0n) {
      continue;
    }
    const atom = snap.atomsByKey.get(k);
    if (atom !== undefined) {
      atoms.push(atom);
    }
  }
  return atoms;
};

const extractTypeMatchFromDatom = (
  datom: ProjectionDatom,
  typeRelation: string,
  typeField: string,
  entityColumn: number,
  kinds: ReadonlySet<string>
): string | undefined => {
  const { relation, tuple } = datom;
  if (relation === typeRelation && tuple.length >= 2) {
    const eid = entityIdFromTuple(tuple, entityColumn);
    const kindVal = valToScalarId(tuple[entityColumn === 0 ? 1 : 0]);
    if (eid !== undefined && kindVal !== undefined && kinds.has(kindVal)) {
      return eid;
    }
  }
  if (tuple.length === 3) {
    const e = valToScalarId(tuple[0]);
    const f = valToScalarId(tuple[1]);
    const v = valToScalarId(tuple[2]);
    if (e !== undefined && f === typeField && v !== undefined && kinds.has(v)) {
      return e;
    }
  }
  if (tuple.length === 4) {
    const e = valToScalarId(tuple[1]);
    const f = valToScalarId(tuple[2]);
    const v = valToScalarId(tuple[3]);
    if (e !== undefined && f === typeField && v !== undefined && kinds.has(v)) {
      return e;
    }
  }
  return undefined;
};

const activeEntitiesOfKind = (
  db: DatalogEngine,
  typeRelation: string,
  typeField: string,
  entityColumn: number,
  kinds: ReadonlySet<string>
): Set<string> => {
  const matched = new Set<string>();
  for (const atom of extractActiveBaseAtoms(db)) {
    const eid = extractTypeMatchFromDatom(
      { added: true, relation: atom.rel, tuple: atom.args, tx: 0 },
      typeRelation,
      typeField,
      entityColumn,
      kinds
    );
    if (eid !== undefined) {
      matched.add(eid);
    }
  }
  return matched;
};

const datomMatchesFields = (
  datom: ProjectionDatom,
  fields: ReadonlySet<string>
): boolean => {
  if (fields.has(datom.relation)) {
    return true;
  }
  if (datom.tuple.length === 3) {
    const f = valToScalarId(datom.tuple[1]);
    if (f !== undefined && fields.has(f)) {
      return true;
    }
  }
  if (datom.tuple.length === 4) {
    const f = valToScalarId(datom.tuple[2]);
    if (f !== undefined && fields.has(f)) {
      return true;
    }
  }
  return false;
};

const extractEntityFromWhereRow = (row: Val): string | undefined => {
  if (row.tag === "obj") {
    const fields = new Map(row.fields);
    const preferred =
      fields.get("?e") ??
      fields.get("?E") ??
      fields.get("e") ??
      fields.get("E") ??
      fields.get("?entity") ??
      fields.get("entity") ??
      fields.get("?id") ??
      fields.get("id") ??
      row.fields[0]?.[1];
    return valToScalarId(preferred);
  }
  return valToScalarId(row);
};

const evaluateWhereEntities = (
  whereExpr: unknown,
  db: DatalogEngine,
  bindings?: Readonly<Record<string, RuntimeVal>>
): Set<string> => {
  const seed = createKernel(bindings === undefined ? undefined : { bindings });
  const state = new KernelState({
    caps: READ_ONLY_CAPS,
    db,
    fuel: createFuel(DEFAULT_FUEL_BUDGET),
  });
  const outcome = runEval(liftWireExpr(whereExpr), seed.env, state);
  const matched = new Set<string>();
  if (outcome.tag !== "ok" || !isDataVal(outcome.value)) {
    return matched;
  }
  const items =
    outcome.value.tag === "arr" ? outcome.value.items : [outcome.value];
  for (const row of items) {
    const eid = extractEntityFromWhereRow(row);
    if (eid !== undefined) {
      matched.add(eid);
    }
  }
  return matched;
};

/** Collects deterministically sorted active wire-encoded facts referencing `entityId`. */
export const collectActiveEntityFacts = (
  db: DatalogEngine,
  entityId: string,
  entityColumn: number
): readonly MaterializedEntityFact[] => {
  const byRel = new Map<
    string,
    { readonly key: string; readonly tuple: readonly unknown[] }[]
  >();
  for (const atom of extractActiveBaseAtoms(db)) {
    if (entityIdFromTuple(atom.args, entityColumn) !== entityId) {
      continue;
    }
    const tuple = atom.args.map(encodeWire);
    const list = byRel.get(atom.rel) ?? [];
    list.push({ key: JSON.stringify(tuple), tuple });
    byRel.set(atom.rel, list);
  }
  const out: MaterializedEntityFact[] = [];
  for (const relation of [...byRel.keys()].sort(keyCmp)) {
    const items = byRel.get(relation) ?? [];
    items.sort((a, b) => keyCmp(a.key, b.key));
    for (const item of items) {
      out.push({ relation, tuple: item.tuple });
    }
  }
  return out;
};

/** Collects all active entity IDs in `db` matching `selector` in canonical sorted order. */
export const collectAllActiveEntities = (
  db: DatalogEngine,
  selector: ProjectionSelector | undefined,
  bindings?: Readonly<Record<string, RuntimeVal>>
): readonly string[] => {
  const entityCol = selector?.entityColumn ?? 0;
  const relFilter =
    selector?.relations === undefined ? undefined : new Set(selector.relations);
  const fieldFilter =
    selector?.fields === undefined ? undefined : new Set(selector.fields);
  const kinds = normalizeKinds(selector?.entityKind);
  const typeRel = selector?.typeRelation ?? DEFAULT_TYPE_RELATION;
  const typeField = selector?.typeField ?? DEFAULT_TYPE_FIELD;
  let candidates = new Set<string>();
  for (const atom of extractActiveBaseAtoms(db)) {
    if (relFilter !== undefined && !relFilter.has(atom.rel)) {
      continue;
    }
    if (
      fieldFilter !== undefined &&
      !datomMatchesFields(
        { added: true, relation: atom.rel, tuple: atom.args, tx: 0 },
        fieldFilter
      )
    ) {
      continue;
    }
    const eid = entityIdFromTuple(atom.args, entityCol);
    if (eid !== undefined) {
      candidates.add(eid);
    }
  }
  if (kinds !== undefined) {
    const ofKind = activeEntitiesOfKind(
      db,
      typeRel,
      typeField,
      entityCol,
      kinds
    );
    candidates = new Set([...candidates].filter((id) => ofKind.has(id)));
  }
  if (selector?.where !== undefined) {
    const whereMatches = evaluateWhereEntities(selector.where, db, bindings);
    candidates = new Set([...candidates].filter((id) => whereMatches.has(id)));
  }
  return [...candidates].sort(keyCmp);
};

const scanChangedDatoms = (
  changedDatoms: readonly ProjectionDatom[],
  entityCol: number,
  relFilter: ReadonlySet<string> | undefined,
  fieldFilter: ReadonlySet<string> | undefined,
  kinds: ReadonlySet<string> | undefined,
  typeRel: string,
  typeField: string
): DatomScanSets => {
  const touchedAll = new Set<string>();
  const touchedByRelOrField = new Set<string>();
  const touchedKindChange = new Set<string>();
  const retractedRels = new Map<string, Set<string>>();
  for (const datom of changedDatoms) {
    const eid = entityIdFromTuple(datom.tuple, entityCol);
    if (eid !== undefined) {
      touchedAll.add(eid);
      const relOk = relFilter === undefined || relFilter.has(datom.relation);
      const fieldOk =
        fieldFilter === undefined || datomMatchesFields(datom, fieldFilter);
      if (relOk && fieldOk) {
        touchedByRelOrField.add(eid);
      }
      if (!datom.added) {
        const rels = retractedRels.get(eid) ?? new Set<string>();
        rels.add(datom.relation);
        retractedRels.set(eid, rels);
      }
    }
    if (kinds !== undefined) {
      const kEid = extractTypeMatchFromDatom(
        datom,
        typeRel,
        typeField,
        entityCol,
        kinds
      );
      if (kEid !== undefined) {
        touchedKindChange.add(kEid);
      }
    }
  }
  return { retractedRels, touchedAll, touchedByRelOrField, touchedKindChange };
};

/** Filters `changedDatoms` through `selector` (relations, fields, entityKind, where, and retractions). */
export const selectChangedEntities = (
  selector: ProjectionSelector | undefined,
  changedDatoms: readonly ProjectionDatom[],
  dbAtWatermark: DatalogEngine,
  bindings?: Readonly<Record<string, RuntimeVal>>
): readonly string[] => {
  const entityCol = selector?.entityColumn ?? 0;
  const relFilter =
    selector?.relations === undefined ? undefined : new Set(selector.relations);
  const fieldFilter =
    selector?.fields === undefined ? undefined : new Set(selector.fields);
  const kinds = normalizeKinds(selector?.entityKind);
  const typeRel = selector?.typeRelation ?? DEFAULT_TYPE_RELATION;
  const typeField = selector?.typeField ?? DEFAULT_TYPE_FIELD;
  const { retractedRels, touchedAll, touchedByRelOrField, touchedKindChange } =
    scanChangedDatoms(
      changedDatoms,
      entityCol,
      relFilter,
      fieldFilter,
      kinds,
      typeRel,
      typeField
    );
  let selected =
    relFilter !== undefined || fieldFilter !== undefined
      ? new Set(touchedByRelOrField)
      : new Set(touchedAll);
  if (kinds !== undefined) {
    const activeKinds = activeEntitiesOfKind(
      dbAtWatermark,
      typeRel,
      typeField,
      entityCol,
      kinds
    );
    const kindEligible = new Set<string>([
      ...touchedKindChange,
      ...[...touchedAll].filter((id) => activeKinds.has(id)),
    ]);
    selected = new Set([...selected].filter((id) => kindEligible.has(id)));
  }
  if (selector?.where !== undefined) {
    const activeWhere = evaluateWhereEntities(
      selector.where,
      dbAtWatermark,
      bindings
    );
    const whereTokens = new Set<string>(selector.whereRelations ?? []);
    if (selector.whereRelations === undefined) {
      collectAstStrings(selector.where, whereTokens);
    }
    selected = new Set(
      [...selected].filter((id) => {
        if (activeWhere.has(id)) {
          return true;
        }
        const retracted = retractedRels.get(id);
        return (
          retracted !== undefined &&
          [...retracted].some((rel) => whereTokens.has(rel))
        );
      })
    );
  }
  return [...selected].sort(keyCmp);
};
