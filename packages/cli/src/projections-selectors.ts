/**
 * Types, selector evaluation, and deterministic entity fact materialization helpers for watermark-gated durable reactive projections in `@lionlang/cli`.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { encodeWire } from "@lionlang/core/evaluation/wire";
import {
  ensureSpinesHydrated,
  type LogicDatabase,
  type TxDatom,
} from "@lionlang/core/logic/database";
import type { JournalStore } from "@lionlang/core/logic/journal";
import type {
  ObjectStore,
  ObjectStoreJournalStore,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import type {
  ProjectionBackfillStatus,
  ProjectionDeliveryReason,
  ProjectionStatus,
} from "./projections-kernel.ts";

export interface ProjectionSelector {
  /** Column index holding the entity ID in relation tuples (default 0). */
  readonly entityColumn?: number;
  /** Entity kind(s) matched via `typeRelation` or `typeField`. */
  readonly entityKind?: string | readonly string[];
  /** Fact/field-based filter (matches relation names or EAV field positions). */
  readonly fields?: readonly string[];
  /** Relation-name filter (Lion native n-ary relations). */
  readonly relations?: readonly string[];
  /** Field URI used for EAV/SEAV type facts (default `"schema:entity:type"`). */
  readonly typeField?: string;
  /** Relation name storing `[entity, kind]` pairs (default `"entity_type"`). */
  readonly typeRelation?: string;
  /** Optional Lion Datalog query expression binding `?e` / `?E` or the first variable. */
  readonly where?: unknown;
  /** Optional explicit relation names referenced by `where` (auto-inferred when omitted). */
  readonly whereRelations?: readonly string[];
}

export interface ProjectionDelivery {
  /** Idempotency key for unordered at-least-once sink delivery (`facn-c-at-least-once-sink-idempotency`). */
  readonly deliveryId: string;
  readonly entities: readonly string[];
  readonly generation: number;
  readonly graph: string;
  readonly projection: string;
  readonly reason: ProjectionDeliveryReason;
  readonly watermark: number;
}

export interface ProjectionBatchConfig {
  readonly maxEntities?: number;
}

export interface ProjectionRetryConfig {
  readonly deadLetter?: boolean;
  readonly initialBackoffMs?: number;
  readonly maxAttempts?: number;
  readonly maxBackoffMs?: number;
  readonly maxDeadLetters?: number;
  readonly maxPendingBatches?: number;
}

export interface ProjectionConfig {
  readonly autoStart?: boolean;
  readonly batch?: ProjectionBatchConfig;
  readonly graph?: string;
  readonly name: string;
  readonly retry?: ProjectionRetryConfig;
  readonly select?: ProjectionSelector;
  readonly sink: ProjectionSinkConfig;
  readonly watermarkMode?: ProjectionWatermarkMode;
}

export interface ProjectionWalCursor {
  readonly lastChunkKey: string;
  readonly lastSeq: number;
}

export interface ProjectionPendingBatch {
  readonly attempts: number;
  readonly createdAtMs: number;
  readonly deliveryId: string;
  readonly entities: readonly string[];
  readonly generation: number;
  readonly lastError?: string;
  readonly nextAttemptAtMs: number;
  readonly reason: ProjectionDeliveryReason;
  readonly watermark: number;
}

export interface ProjectionDeadLetter {
  readonly attempts: number;
  readonly createdAtMs: number;
  readonly deliveryId: string;
  readonly entities: readonly string[];
  readonly failedAtMs: number;
  readonly generation: number;
  readonly lastError: string;
  readonly reason: ProjectionDeliveryReason;
  readonly watermark: number;
}

export interface ProjectionBackfillState {
  readonly cursor: string | null;
  readonly finishedAtMs: number | null;
  readonly processed: number;
  readonly startedAtMs: number | null;
  readonly status: ProjectionBackfillStatus;
  readonly watermark: number;
}

export interface ProjectionStats {
  readonly deliveredBatches: number;
  readonly deliveredEntities: number;
  readonly failedDeliveries: number;
  readonly lastDeliveryAtMs: number | null;
  readonly lastError: string | null;
}

export interface ProjectionDurableState {
  readonly backfill: ProjectionBackfillState;
  readonly cursorWatermark: number;
  readonly deadLetters: readonly ProjectionDeadLetter[];
  readonly generation: number;
  readonly graph: string;
  readonly name: string;
  readonly pendingBatches: readonly ProjectionPendingBatch[];
  readonly stats: ProjectionStats;
  readonly status: ProjectionStatus;
  readonly walCursor: ProjectionWalCursor;
}

export interface MaterializedEntityFact {
  readonly relation: string;
  readonly tuple: readonly unknown[];
}

export interface MaterializedEntityDocument {
  readonly facts: readonly MaterializedEntityFact[];
  readonly graph: string;
  readonly id: string;
  readonly tombstone: boolean;
  readonly updatedAt: number;
  readonly watermark: number;
}

export interface ProjectionStatusSnapshot {
  readonly backfill: ProjectionBackfillState;
  readonly cursorWatermark: number;
  readonly deadLetterCount: number;
  readonly generation: number;
  readonly graph: string;
  readonly lag: number;
  readonly name: string;
  readonly pendingCount: number;
  readonly publishedWatermark: number;
  readonly sinkKind: ProjectionSinkConfig["kind"];
  readonly stats: ProjectionStats;
  readonly status: ProjectionStatus;
  readonly walCursor: ProjectionWalCursor;
  readonly watermarkMode: ProjectionWatermarkMode;
}

export interface ProjectionTickResult {
  readonly backfillEnqueued: number;
  readonly deliveredBatches: number;
  readonly failedBatches: number;
  readonly lag: number;
  readonly name: string;
  readonly scannedEntries: number;
  readonly status: ProjectionStatus;
  readonly watermark: number;
}

export interface ProjectionSource {
  readonly database: LogicDatabase;
  readonly environment: Record<string, unknown>;
  readonly journalStore: JournalStore;
  readonly objectStoreJournal?: ObjectStoreJournalStore;
  readonly revision: number;
}

export interface ProjectionManagerOptions {
  readonly now?: () => number;
  readonly objectStore?: ObjectStore;
  readonly projections?: readonly ProjectionConfig[];
  readonly source: ProjectionSource;
  readonly statePrefix?: string;
}

interface DatomScanSets {
  readonly retractedRels: Map<string, Set<string>>;
  readonly touchedAll: Set<string>;
  readonly touchedByRelOrField: Set<string>;
  readonly touchedKindChange: Set<string>;
}

export type ProjectionWatermarkMode = "manifest" | "checkpoint";

export type ProjectionSinkHandler = (
  batch: ProjectionDelivery
) => Promise<void> | void;

export type ProjectionSinkConfig =
  | { readonly handler: ProjectionSinkHandler; readonly kind: "callback" }
  | {
      readonly fetchFn?: typeof fetch;
      readonly headers?: Readonly<Record<string, string>>;
      readonly kind: "webhook";
      readonly url: string;
    }
  | {
      readonly entityColumn?: number;
      readonly graph?: string;
      readonly kind: "object-store";
      readonly objectStore?: ObjectStore;
      readonly prefix?: string;
    };

export const DEFAULT_TYPE_RELATION = "entity_type";

export const DEFAULT_TYPE_FIELD = "schema:entity:type";

export const DEFAULT_ENTITY_PREFIX = "entities/";

export const DEFAULT_STATE_PREFIX = "projections/";

export const normalizePrefix = (prefix: string): string =>
  prefix === "" || prefix.endsWith("/") ? prefix : `${prefix}/`;

export const parseSeqFromWalPath = (path: string): number => {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const dot = file.indexOf(".");
  const parsed = Number.parseInt(dot >= 0 ? file.slice(0, dot) : file, 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const safeSegment = (value: string): string =>
  value === "." || value === ".."
    ? encodeURIComponent(`_${value}`)
    : encodeURIComponent(value);

export const materializedEntityPath = (
  prefix: string,
  graph: string,
  entityId: string
): string =>
  `${normalizePrefix(prefix)}${safeSegment(graph)}/${safeSegment(entityId)}.json`;

export const chunkEntities = (
  entities: readonly string[],
  maxEntities: number
): readonly (readonly string[])[] => {
  const chunks: (readonly string[])[] = [] as (readonly string[])[];
  for (let i = 0; i < entities.length; i += maxEntities) {
    chunks.push(entities.slice(i, i + maxEntities));
  }
  return chunks;
};

const scalarToId = (val: unknown): string | undefined => {
  if (typeof val === "string") {
    return val;
  }
  if (
    typeof val === "number" ||
    typeof val === "bigint" ||
    typeof val === "boolean"
  ) {
    return String(val);
  }
  return undefined;
};

const entityIdFromTuple = (
  tuple: readonly unknown[],
  entityColumn: number
): string | undefined =>
  entityColumn >= 0 && entityColumn < tuple.length
    ? scalarToId(tuple[entityColumn])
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

const extractTypeMatchFromDatom = (
  datom: TxDatom,
  typeRelation: string,
  typeField: string,
  entityColumn: number,
  kinds: ReadonlySet<string>
): string | undefined => {
  const __d0 = datom;
  const relation = __d0.relation;
  const tuple = __d0.tuple;
  if (relation === typeRelation && tuple.length >= 2) {
    const eid = entityIdFromTuple(tuple, entityColumn);
    const kindVal = scalarToId(tuple[entityColumn === 0 ? 1 : 0]);
    if (eid !== undefined && kindVal !== undefined && kinds.has(kindVal)) {
      return eid;
    }
  }
  if (tuple.length === 3) {
    const __d1 = [
      scalarToId(tuple[0]),
      scalarToId(tuple[1]),
      scalarToId(tuple[2]),
    ];
    const e = __d1[0];
    const f = __d1[1];
    const v = __d1[2];
    if (e !== undefined && f === typeField && v !== undefined && kinds.has(v)) {
      return e;
    }
  }
  if (tuple.length === 4) {
    const __d2 = [
      scalarToId(tuple[1]),
      scalarToId(tuple[2]),
      scalarToId(tuple[3]),
    ];
    const e = __d2[0];
    const f = __d2[1];
    const v = __d2[2];
    if (e !== undefined && f === typeField && v !== undefined && kinds.has(v)) {
      return e;
    }
  }
  return undefined;
};

const activeEntitiesOfKind = (
  db: LogicDatabase,
  typeRelation: string,
  typeField: string,
  entityColumn: number,
  kinds: ReadonlySet<string>
): Set<string> => {
  const matched = new Set<string>();
  for (const __item3 of db.facts) {
    const relation = __item3[0];
    const rows = __item3[1];
    for (const tuple of rows.values()) {
      const eid = extractTypeMatchFromDatom(
        { added: true, relation, tuple, tx: 0 },
        typeRelation,
        typeField,
        entityColumn,
        kinds
      );
      if (eid !== undefined) {
        matched.add(eid);
      }
    }
  }
  return matched;
};

const datomMatchesFields = (
  datom: TxDatom,
  fields: ReadonlySet<string>
): boolean => {
  if (fields.has(datom.relation)) {
    return true;
  }
  if (datom.tuple.length === 3) {
    const f = scalarToId(datom.tuple[1]);
    if (f !== undefined && fields.has(f)) {
      return true;
    }
  }
  if (datom.tuple.length === 4) {
    const f = scalarToId(datom.tuple[2]);
    if (f !== undefined && fields.has(f)) {
      return true;
    }
  }
  return false;
};

const evaluateWhereEntities = async (
  whereExpr: unknown,
  db: LogicDatabase,
  environment: Record<string, unknown>
): Promise<Set<string>> => {
  const result = await Effect.runPromise(
    run(whereExpr, environment, {
      database: db,
      permissions: { readOnly: true },
    })
  );
  const matched = new Set<string>();
  if (!Array.isArray(result)) {
    return matched;
  }
  for (const row of result) {
    if (typeof row === "object" && row !== null && !Array.isArray(row)) {
      const rec = row as Record<string, unknown>;
      const preferred =
        rec.e ?? rec.E ?? rec.entity ?? rec.id ?? Object.values(rec)[0];
      const eid = scalarToId(preferred);
      if (eid !== undefined) {
        matched.add(eid);
      }
    } else {
      const eid = scalarToId(row);
      if (eid !== undefined) {
        matched.add(eid);
      }
    }
  }
  return matched;
};

export const collectActiveEntityFacts = async (
  db: LogicDatabase,
  entityId: string,
  entityColumn: number
): Promise<readonly MaterializedEntityFact[]> => {
  await Effect.runPromise(ensureSpinesHydrated(db));
  const out: MaterializedEntityFact[] = [] as MaterializedEntityFact[];
  for (const relation of [...db.facts.keys()].sort()) {
    const rows = db.facts.get(relation);
    if (rows === undefined) {
      continue;
    }
    const matching: { readonly key: string; readonly tuple: unknown[] }[] =
      [] as { readonly key: string; readonly tuple: unknown[] }[];
    for (const tuple of rows.values()) {
      if (entityIdFromTuple(tuple, entityColumn) === entityId) {
        const encoded = encodeWire(tuple) as unknown[];
        matching.push({ key: JSON.stringify(encoded), tuple: encoded });
      }
    }
    matching.sort((a, b) => a.key.localeCompare(b.key));
    for (const item of matching) {
      out.push({ relation, tuple: item.tuple });
    }
  }
  return out;
};

export const collectAllActiveEntities = async (
  db: LogicDatabase,
  selector: ProjectionSelector | undefined,
  environment: Record<string, unknown>
): Promise<readonly string[]> => {
  await Effect.runPromise(ensureSpinesHydrated(db));
  const entityCol = selector?.entityColumn ?? 0;
  const relFilter =
    selector?.relations === undefined ? undefined : new Set(selector.relations);
  const fieldFilter =
    selector?.fields === undefined ? undefined : new Set(selector.fields);
  const kinds = normalizeKinds(selector?.entityKind);
  const typeRel = selector?.typeRelation ?? DEFAULT_TYPE_RELATION;
  const typeField = selector?.typeField ?? DEFAULT_TYPE_FIELD;
  let candidates = new Set<string>();
  for (const __item4 of db.facts) {
    const relation = __item4[0];
    const rows = __item4[1];
    if (relFilter !== undefined && !relFilter.has(relation)) {
      continue;
    }
    for (const tuple of rows.values()) {
      if (
        fieldFilter !== undefined &&
        !datomMatchesFields(
          { added: true, relation, tuple, tx: 0 },
          fieldFilter
        )
      ) {
        continue;
      }
      const eid = entityIdFromTuple(tuple, entityCol);
      if (eid !== undefined) {
        candidates.add(eid);
      }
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
    const whereMatches = await evaluateWhereEntities(
      selector.where,
      db,
      environment
    );
    candidates = new Set([...candidates].filter((id) => whereMatches.has(id)));
  }
  return [...candidates].sort();
};

const scanChangedDatoms = (
  changedDatoms: readonly TxDatom[],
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

const filterByWhereSelector = async (
  selected: ReadonlySet<string>,
  selector: ProjectionSelector,
  retractedRels: ReadonlyMap<string, ReadonlySet<string>>,
  dbAtWatermark: LogicDatabase,
  environment: Record<string, unknown>
): Promise<Set<string>> => {
  const activeWhere = await evaluateWhereEntities(
    selector.where,
    dbAtWatermark,
    environment
  );
  const whereTokens = new Set<string>(selector.whereRelations ?? []);
  if (selector.whereRelations === undefined) {
    collectAstStrings(selector.where, whereTokens);
  }
  return new Set(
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
};

export const selectChangedEntities = async (
  selector: ProjectionSelector | undefined,
  changedDatoms: readonly TxDatom[],
  dbAtWatermark: LogicDatabase,
  environment: Record<string, unknown>
): Promise<readonly string[]> => {
  const entityCol = selector?.entityColumn ?? 0;
  const relFilter =
    selector?.relations === undefined ? undefined : new Set(selector.relations);
  const fieldFilter =
    selector?.fields === undefined ? undefined : new Set(selector.fields);
  const kinds = normalizeKinds(selector?.entityKind);
  const typeRel = selector?.typeRelation ?? DEFAULT_TYPE_RELATION;
  const typeField = selector?.typeField ?? DEFAULT_TYPE_FIELD;
  const __d5 = scanChangedDatoms(
    changedDatoms,
    entityCol,
    relFilter,
    fieldFilter,
    kinds,
    typeRel,
    typeField
  );
  const retractedRels = __d5.retractedRels;
  const touchedAll = __d5.touchedAll;
  const touchedByRelOrField = __d5.touchedByRelOrField;
  const touchedKindChange = __d5.touchedKindChange;
  let selected =
    relFilter !== undefined || fieldFilter !== undefined
      ? new Set(touchedByRelOrField)
      : new Set(touchedAll);
  if (kinds !== undefined) {
    await Effect.runPromise(ensureSpinesHydrated(dbAtWatermark));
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
    selected = await filterByWhereSelector(
      selected,
      selector,
      retractedRels,
      dbAtWatermark,
      environment
    );
  }
  return [...selected].sort();
};
