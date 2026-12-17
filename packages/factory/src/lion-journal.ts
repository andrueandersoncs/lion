/**
 * Durable WAL `JournaledDatabase`, pure Promise Effect Reconciler, CALM analysis,
 * counterfactual Z-Set semantic diffing, and De Bruijn kernel trace certificates
 * built directly on `@lionlang/core` and `@lionlang/store`.
 */

import { atomKey, type JsonExpr, keyCmp, type Val } from "@lionlang/core";
import { MemoryObjectStore, type ObjectStore } from "@lionlang/store";
import { valToJs } from "./lion-bindings.ts";
import {
  evalLionSync,
  FactoryDatabase,
  queryDb,
  whyDb,
} from "./lion-runtime.ts";

export {
  buildTraceProof,
  type TraceProofCertificate,
  verifyTraceProof,
} from "./lion-trace-proof.ts";

export interface JournalEntry {
  readonly idempotencyKey?: string;
  readonly program: JsonExpr;
  readonly revision: number;
  readonly timestampMs: number;
}

export interface JournalStore {
  readonly append: (entry: JournalEntry) => Promise<void>;
  readonly readAll: () => Promise<readonly JournalEntry[]>;
}

const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder();

/** Durable byte-level WAL store backed by any `@lionlang/store` `ObjectStore`. */
export class ObjectStoreJournalStore implements JournalStore {
  private readonly store: ObjectStore;
  private readonly prefix: string;

  constructor(store: ObjectStore, prefix = "journal/") {
    this.store = store;
    this.prefix = prefix.endsWith("/") ? prefix : `${prefix}/`;
  }

  private keyFor(revision: number): string {
    return `${this.prefix}${String(revision).padStart(12, "0")}.json`;
  }

  async append(entry: JournalEntry): Promise<void> {
    const bytes = utf8Enc.encode(JSON.stringify(entry));
    await this.store.putIfAbsent(this.keyFor(entry.revision), bytes);
  }

  async readAll(): Promise<readonly JournalEntry[]> {
    const keys = (await this.store.list(this.prefix))
      .filter((k) => k.endsWith(".json"))
      .sort(keyCmp);
    const entries: JournalEntry[] = [];
    for (const key of keys) {
      const raw = await this.store.get(key);
      if (raw !== undefined) {
        entries.push(JSON.parse(utf8Dec.decode(raw)) as JournalEntry);
      }
    }
    return entries.sort((a, b) => a.revision - b.revision);
  }
}

/** In-memory WAL store backed by `@lionlang/store`'s `MemoryObjectStore`. */
export class MemoryJournalStore extends ObjectStoreJournalStore {
  constructor() {
    super(new MemoryObjectStore());
  }
}

export interface JournaledDatabase {
  readonly commit: (
    program: unknown,
    opts?: { readonly idempotencyKey?: string }
  ) => Promise<{ readonly deduplicated: boolean; readonly revision: number }>;
  readonly database: FactoryDatabase;
  readonly entries: () => readonly JournalEntry[];
  readonly revision: number;
}

const journalHistoryMap = new WeakMap<
  FactoryDatabase,
  readonly JournalEntry[]
>();

/** Opens (or replays on crash recovery) a durable WAL-backed `JournaledDatabase`. */
export const openJournal = async (
  store: JournalStore
): Promise<JournaledDatabase> => {
  const existing = await store.readAll();
  let db = new FactoryDatabase();
  const entries: JournalEntry[] = [];
  const idemMap = new Map<string, number>();

  for (const entry of existing) {
    evalLionSync(entry.program, { database: db });
    entries.push(entry);
    if (entry.idempotencyKey !== undefined) {
      idemMap.set(entry.idempotencyKey, entry.revision);
    }
  }
  journalHistoryMap.set(db, [...entries]);

  const commit = async (
    program: unknown,
    opts?: { readonly idempotencyKey?: string }
  ): Promise<{ readonly deduplicated: boolean; readonly revision: number }> => {
    const key = opts?.idempotencyKey;
    if (key !== undefined) {
      const prevRev = idemMap.get(key);
      if (prevRev !== undefined) {
        return { deduplicated: true, revision: prevRev };
      }
    }
    const nextRev = entries.length + 1;
    const candidate = db.clone();
    evalLionSync(program, { database: candidate });
    const entry: JournalEntry = {
      ...(key === undefined ? {} : { idempotencyKey: key }),
      program: program as JsonExpr,
      revision: nextRev,
      timestampMs: Date.now(),
    };
    await store.append(entry);
    entries.push(entry);
    if (key !== undefined) {
      idemMap.set(key, nextRev);
    }
    db = candidate;
    journalHistoryMap.set(db, [...entries]);
    return { deduplicated: false, revision: nextRev };
  };

  return {
    commit,
    get database() {
      return db;
    },
    entries: () => [...entries],
    get revision() {
      return entries.length;
    },
  };
};

/** Replays committed WAL entries `1..targetRevision` to reconstruct historical state as-of a revision. */
export const viewDatabaseAsOf = (
  dbOrJournal: FactoryDatabase | JournaledDatabase,
  targetRevision: number
): FactoryDatabase => {
  const history =
    "entries" in dbOrJournal
      ? dbOrJournal.entries()
      : (journalHistoryMap.get(dbOrJournal) ?? []);
  const historical = new FactoryDatabase();
  for (const entry of history) {
    if (entry.revision > targetRevision) {
      break;
    }
    evalLionSync(entry.program, { database: historical });
  }
  return historical;
};

/* ── Declarative Effect Reconciler ──────────────────────────────────────── */

export interface ProposedAct {
  readonly id: string;
  readonly kind: string;
  readonly payload: unknown;
}

export interface ReconcileProtocol {
  readonly doneRelation: string;
  readonly failedRelation: string;
  readonly wantRelation: string;
}

const DEFAULT_PROTOCOL: ReconcileProtocol = {
  doneRelation: "act_done",
  failedRelation: "act_failed",
  wantRelation: "want_act",
};

/** Previews all pending declarative `want_act` rows not yet in `act_done` or `act_failed`. */
export const previewProposedActs = (
  db: FactoryDatabase,
  opts?: { readonly protocol?: ReconcileProtocol }
): { readonly all: readonly ProposedAct[] } => {
  const protocol = opts?.protocol ?? DEFAULT_PROTOCOL;
  if (!db.relations.has(protocol.wantRelation)) {
    return { all: [] };
  }
  const wanted = queryDb(db, [
    protocol.wantRelation,
    "?id",
    "?kind",
    "?payload",
  ]);
  const doneIds = new Set(
    db.relations.has(protocol.doneRelation)
      ? queryDb(db, [protocol.doneRelation, "?id", "?_", "?_"]).map((r) =>
          String(r.id)
        )
      : []
  );
  const failedIds = new Set(
    db.relations.has(protocol.failedRelation)
      ? queryDb(db, [protocol.failedRelation, "?id", "?_", "?_"]).map((r) =>
          String(r.id)
        )
      : []
  );
  const pending: ProposedAct[] = [];
  for (const row of wanted) {
    const id = String(row.id ?? "");
    if (!(doneIds.has(id) || failedIds.has(id))) {
      pending.push({
        id,
        kind: String(row.kind ?? ""),
        payload: row.payload,
      });
    }
  }
  pending.sort((a, b) => keyCmp(a.id, b.id));
  return { all: pending };
};

export interface ReconcileOutcome {
  readonly error?: unknown;
  readonly id: string;
  readonly kind: string;
  readonly ok: boolean;
  readonly payload: unknown;
  readonly result?: unknown;
}

export type ActHandler = (
  payload: unknown,
  act: ProposedAct
) => Promise<unknown> | unknown;

/** Runs one deterministic reconciliation pass over pending `want_act` rows. */
export const reconcileOnce = async (
  journal: JournaledDatabase,
  handlers: Readonly<Record<string, ActHandler>>,
  opts: {
    readonly onResult: (outcome: ReconcileOutcome) => unknown;
    readonly protocol?: ReconcileProtocol;
  }
): Promise<{
  readonly executed: readonly string[];
  readonly idle: boolean;
  readonly pending: readonly string[];
  readonly revision: number;
}> => {
  const { all } = previewProposedActs(journal.database, opts);
  if (all.length === 0) {
    return {
      executed: [],
      idle: true,
      pending: [],
      revision: journal.revision,
    };
  }
  const executed: string[] = [];
  const pending: string[] = [];

  const startedIds = new Set(
    journal.database.getBaseTuples("act_started").map((t) => String(t[0]))
  );
  for (const act of all) {
    const handler = handlers[act.kind];
    if (handler === undefined || startedIds.has(act.id)) {
      pending.push(act.id);
      continue;
    }
    await journal.commit(
      [
        "begin",
        ["rel", "act_started", ["quote", ["str"]]],
        ["fact", "act_started", ["quote", act.id]],
      ],
      { idempotencyKey: `start:${act.id}` }
    );
    let outcome: ReconcileOutcome;
    try {
      const result = await handler(act.payload, act);
      outcome = {
        id: act.id,
        kind: act.kind,
        ok: true,
        payload: act.payload,
        result,
      };
    } catch (error) {
      outcome = {
        error,
        id: act.id,
        kind: act.kind,
        ok: false,
        payload: act.payload,
      };
    }
    await journal.commit(opts.onResult(outcome), {
      idempotencyKey: `act:${act.id}`,
    });
    executed.push(act.id);
  }

  return {
    executed,
    idle: executed.length === 0 && pending.length === 0,
    pending,
    revision: journal.revision,
  };
};

/* ── CALM Monotonicity & Z-Set Counterfactual Diffing ──────────────────── */

export interface CalmAnalysis {
  readonly coordinationFree: boolean;
  readonly effectTiers: Readonly<Record<string, "cartesian" | "ordered">>;
  readonly monotone: boolean;
  readonly nonMonotoneRelations: readonly string[];
  readonly ruleCount: number;
}

/** Classifies a `FactoryDatabase` under CALM monotonicity (negation / aggregate presence). */
export const analyzeCalm = (db: FactoryDatabase): CalmAnalysis => {
  const nonMonotone = new Set<string>();
  const dependsOn = new Map<string, Set<string>>();
  for (const rule of db.engine.rules) {
    if (!rule.head) {
      continue;
    }
    let deps = dependsOn.get(rule.head.rel);
    if (!deps) {
      deps = new Set();
      dependsOn.set(rule.head.rel, deps);
    }
    for (const g of rule.body) {
      if (g.tag === "neg") {
        nonMonotone.add(rule.head.rel);
        deps.add(g.goal.rel);
      } else if (g.tag === "pos") {
        deps.add(g.goal.rel);
      }
    }
  }
  for (const spec of db.derives.values()) {
    if (spec.kind === "aggregate") {
      nonMonotone.add(spec.head[0]);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [rel, deps] of dependsOn) {
      if (nonMonotone.has(rel)) {
        continue;
      }
      for (const dep of deps) {
        if (nonMonotone.has(dep)) {
          nonMonotone.add(rel);
          changed = true;
          break;
        }
      }
    }
  }
  const effectTiers: Record<string, "cartesian" | "ordered"> = {};
  for (const rel of db.relations.keys()) {
    effectTiers[rel] = nonMonotone.has(rel) ? "ordered" : "cartesian";
  }
  const monotone = db.engine.isCalmMonotone() && nonMonotone.size === 0;
  return {
    coordinationFree: monotone,
    effectTiers,
    monotone,
    nonMonotoneRelations: [...nonMonotone].sort(keyCmp),
    ruleCount: db.ruleExprs.length,
  };
};

export interface ZSetDeltaEntry {
  readonly relation: string;
  readonly tuple: readonly unknown[];
  readonly weight: -1 | 1;
  readonly why?: unknown;
}

export interface ZSetDeltaReport {
  readonly addedCount: number;
  readonly entries: readonly ZSetDeltaEntry[];
  readonly removedCount: number;
}

/** Computes exact Z-Set semantic blast-radius diffs between `baseDb` and speculative `candidateChanges`. */
export const zsetDelta = (
  baseDb: FactoryDatabase,
  candidateChanges: unknown,
  opts?: {
    readonly explain?: boolean;
    readonly relations?: readonly string[];
  }
): ZSetDeltaReport => {
  const targetRels = new Set(opts?.relations ?? [...baseDb.relations.keys()]);
  const beforeSnap = baseDb.materializeCone(targetRels).snap;
  const candDb = baseDb.clone();
  evalLionSync(candidateChanges, { checkInvariants: false, database: candDb });
  const afterSnap = candDb.materializeCone(targetRels).snap;

  const beforeMap = new Map<string, readonly [string, readonly Val[]]>();
  for (const k of beforeSnap.loKeys) {
    const a = beforeSnap.atomsByKey.get(k);
    if (a && targetRels.has(a.rel)) {
      beforeMap.set(k, [a.rel, a.args]);
    }
  }
  const afterMap = new Map<string, readonly [string, readonly Val[]]>();
  for (const k of afterSnap.loKeys) {
    const a = afterSnap.atomsByKey.get(k);
    if (a && targetRels.has(a.rel)) {
      afterMap.set(k, [a.rel, a.args]);
    }
  }

  const entries: ZSetDeltaEntry[] = [];
  let addedCount = 0;
  let removedCount = 0;

  for (const [k, [rel, args]] of afterMap) {
    if (!beforeMap.has(k)) {
      const tuple = args.map(valToJs);
      entries.push({
        relation: rel,
        tuple,
        weight: 1,
        ...(opts?.explain
          ? { why: whyDb(candDb, [rel, ...tuple.map((x) => ["quote", x])]) }
          : {}),
      });
      addedCount += 1;
    }
  }
  for (const [k, [rel, args]] of beforeMap) {
    if (!afterMap.has(k)) {
      const tuple = args.map(valToJs);
      entries.push({
        relation: rel,
        tuple,
        weight: -1,
        ...(opts?.explain
          ? { why: whyDb(baseDb, [rel, ...tuple.map((x) => ["quote", x])]) }
          : {}),
      });
      removedCount += 1;
    }
  }

  entries.sort((a, b) =>
    keyCmp(
      `${a.relation}:${a.weight}:${JSON.stringify(a.tuple)}`,
      `${b.relation}:${b.weight}:${JSON.stringify(b.tuple)}`
    )
  );
  return { addedCount, entries, removedCount };
};

export const atomKeyOf = atomKey;
