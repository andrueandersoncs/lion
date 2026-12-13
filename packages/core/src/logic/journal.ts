/**
 * Append-only revisioned journal with optimistic concurrency, checkpoints, and copy-on-write branching.
 */

import { Effect, Exit, Semaphore } from "effect";
import {
  ConflictError,
  type LogicError,
  logicError,
} from "@/errors/evaluation";
import { type RunOptions, run, runWithMetrics } from "@/evaluation/evaluate";
import {
  countBaseFacts,
  type DatabasePermissions,
  type ExecutionLimits,
  type ExecutionMetrics,
} from "@/evaluation/sandbox";
import { decodeWire, encodeWire, stringifyWire } from "@/evaluation/wire";
import {
  copyOf,
  type ExcisionRecord,
  exciseDatabase,
  LogicDatabase,
  listenDatabase,
  type TxDatom,
  type TxRecord,
  type TxReport,
} from "@/logic/database";
import {
  entryInRange,
  forkedCheckpointCap,
  forkedOverlayAfter,
  forkedParentReadCap,
  hasRevisionConflict,
  shouldReadOverlay,
} from "@/logic/journal-kernel";
import type { Tuple } from "@/logic/model";
import {
  type BlockStore,
  loadDatabaseFromProlly,
  MemoryBlockStore,
  type ProllyNode,
  type ProllyRoot,
  snapshotDatabaseToProlly,
  verifyProllyBlock,
} from "@/logic/prolly";
import { loadDatabase, saveDatabase } from "@/logic/snapshot";
import { journalIdempotencyMsg } from "@/logic/terms";
import { tellWatchers, transferWatchers } from "@/logic/watch";
import { sha256Utf8 } from "@/modules/lib/encoding";
import type { EvaluationError } from "@/types/evaluation";

export {
  type AbortCapability,
  CopyOnSnapshotEventLog,
  createEventSourcingCapsule,
  type EventSchemaVersionRange,
  type EventSnapshot,
  EventSourcingAbortError,
  type EventSourcingCapsule,
  type EventSourcingContext,
  type EventSourcingFailure,
  type EventSourcingLogic,
  type EventSourcingResult,
  type EventSourcingRunOptions,
  type EventSourcingSuccess,
  type EventTransition,
  type ExternalRollbackParticipant,
  type ReaderCapability,
  type RecoverSomeMatch,
  type ReplayEventsOptions,
  replayEvents,
  runEventSourcing,
  runEventSourcingEffect,
  runEventSourcingInfallible,
  type StateCell,
  type StateReader,
  type TransitionEffectViolation,
  type TransitionValidationResult,
  verifyTransitionCartesian,
  writeEvent,
} from "@/logic/event-sourcing";

export interface IdempotencyRecord {
  /** Canonical wire JSON of the original program for mismatch detection. */
  readonly programWire: string;
  /** Wire-encoded return value of the original commit. */
  readonly result: unknown;
  readonly revision: number;
}

export interface CommitReceipt {
  readonly idempotencyKey: string;
  readonly revision: number;
  readonly value: unknown;
}

export interface JournalEntry {
  readonly baseRevision: number;
  /** Optional caller-supplied idempotency key for safe commit retries. */
  readonly idempotencyKey?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
  /** Wire-encoded Lion program that reproduces this transaction's mutations. */
  readonly program: unknown;
  /** Receipt-only WAL entries replay null and keep the original identity here. */
  readonly receiptProgramWire?: string;
  /** Wire-encoded return value (recorded when `idempotencyKey` is set). */
  readonly result?: unknown;
  readonly revision: number;
  readonly timestampMs: number;
}

export interface CompactOptions {
  /** When true, persists per-transaction `db/tx-log` metadata and historical retractions inside the checkpoint so they survive reopen (default false for bounded storage). */
  readonly retainHistory?: boolean;
}

export interface JournalCheckpoint {
  readonly excisions?: readonly ExcisionRecord[];
  /** Persisted idempotency receipts up to `revision` so dedup survives compaction. */
  readonly idempotency?: Readonly<Record<string, IdempotencyRecord>>;
  readonly nextTxId?: number;
  /** Content-addressed Prolly Merkle root when backed by a `BlockStore`. */
  readonly prollyRoot?: ProllyRoot;
  /** Digests prevent reusing erased receipt keys without retaining their contents. */
  readonly retiredReceipts?: readonly string[];
  readonly revision: number;
  /** Wire-encoded Lion snapshot program produced by `saveDatabase` (legacy/in-memory fallback). */
  readonly snapshot?: unknown;
  readonly timestampMs: number;
  /** Opt-in wire-encoded `TxRecord[]` history preserved across compaction when `retainHistory: true` (scrubbed by `excise`). */
  readonly txHistory?: unknown;
}

export interface JournalStore {
  readonly append: (entry: JournalEntry) => Effect.Effect<void, LogicError>;
  /** Atomic group commit. Required when more than one entry must be persisted. */
  readonly appendBatch?: (
    entries: readonly JournalEntry[]
  ) => Effect.Effect<void, LogicError>;
  /** Optional content-addressed block store enabling incremental Prolly checkpoints. */
  readonly blockStore?: BlockStore | undefined;
  readonly latestCheckpoint: (
    atOrBeforeRevision?: number
  ) => Effect.Effect<JournalCheckpoint | undefined, LogicError>;
  readonly readRange: (
    afterRevision: number,
    upToRevision?: number
  ) => Effect.Effect<readonly JournalEntry[], LogicError>;
  /** Optional physical excision hook: purges prior WAL entries and checkpoints and installs a scrubbed post-excision checkpoint. */
  readonly replaceHistory?: (
    checkpoint: JournalCheckpoint
  ) => Effect.Effect<void, LogicError>;
  readonly saveCheckpoint: (
    checkpoint: JournalCheckpoint
  ) => Effect.Effect<void, LogicError>;
}

export interface CommitOptions {
  /** Optimistic concurrency check: fails with `ConflictError` if stale. */
  readonly expectedRevision?: number;
  /** Optional idempotency key: retries with the same program reuse the recorded receipt. */
  readonly idempotencyKey?: string;
  readonly limits?: ExecutionLimits;
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly permissions?: DatabasePermissions;
}

export interface CommitResult {
  readonly changed: boolean;
  /** True when this call reused a previously committed `idempotencyKey`. */
  readonly deduplicated?: boolean;
  readonly entry: JournalEntry | undefined;
  readonly metrics: ExecutionMetrics;
  readonly revision: number;
  readonly touchedRelations: readonly string[];
  readonly txData: readonly TxDatom[];
  readonly value: unknown;
}

export interface Branch {
  readonly baseRevision: number;
  readonly journal: JournaledDatabase;
  readonly name: string;
}

export interface ReplicaSyncResult {
  readonly appliedEntries: number;
  readonly fromRevision: number;
  readonly toRevision: number;
}

export interface ReplicaReadOptions {
  /** When true, fall back to the last-known-good local snapshot if the store is unreachable or behind `minRevision`. */
  readonly allowFallback?: boolean;
  readonly consistency?: ReadConsistency;
  readonly limits?: ExecutionLimits;
  readonly maxStalenessMs?: number;
  readonly minRevision?: number;
  readonly onMetrics?: RunOptions["onMetrics"];
}

export interface ReplicaReadResult {
  readonly consistency: ReadConsistency;
  readonly consistencyFallback: boolean;
  readonly fallbackReason?: string;
  readonly revision: number;
  readonly stalenessMs: number;
  readonly value: unknown;
}

export type ReadConsistency = "eventual" | "strong";

const buildRunOptions = (
  database: LogicDatabase,
  opts: CommitOptions
): Omit<RunOptions, "onMetrics"> => ({
  database,
  ...(opts.limits === undefined ? {} : { limits: opts.limits }),
  ...(opts.permissions === undefined ? {} : { permissions: opts.permissions }),
});

const buildJournalEntry = (
  baseRev: number,
  program: unknown,
  receiptProgramWire: string | undefined,
  value: unknown,
  opts: CommitOptions
): JournalEntry => ({
  baseRevision: baseRev,
  ...(opts.idempotencyKey === undefined
    ? {}
    : { idempotencyKey: opts.idempotencyKey, result: encodeWire(value) }),
  ...(opts.meta === undefined ? {} : { meta: opts.meta }),
  program: receiptProgramWire === undefined ? encodeWire(program) : null,
  ...(receiptProgramWire === undefined ? {} : { receiptProgramWire }),
  revision: baseRev + 1,
  timestampMs: Date.now(),
});

const recordIdempotent = (
  target: Map<string, IdempotencyRecord>,
  entry: JournalEntry
): void => {
  if (entry.idempotencyKey !== undefined) {
    target.set(entry.idempotencyKey, {
      programWire: entry.receiptProgramWire ?? JSON.stringify(entry.program),
      result: entry.result,
      revision: entry.revision,
    });
  }
};

export const selectLatestCheckpoint = <T extends { readonly revision: number }>(
  checkpoints: readonly T[],
  atOrBeforeRevision?: number
): T | undefined => {
  let best: T | undefined;
  for (const cp of checkpoints) {
    if (
      (atOrBeforeRevision === undefined || cp.revision <= atOrBeforeRevision) &&
      (best === undefined || cp.revision > best.revision)
    ) {
      best = cp;
    }
  }
  return best;
};

const applyJournalEntries = (
  entries: readonly JournalEntry[],
  environment: Record<string, unknown>,
  database: LogicDatabase,
  idempotency: Map<string, IdempotencyRecord>,
  baseRevision: number
): Effect.Effect<number, EvaluationError> =>
  Effect.gen(function* () {
    let lastRevision = baseRevision;
    for (const entry of entries) {
      if (
        entry.baseRevision !== lastRevision ||
        entry.revision !== lastRevision + 1 ||
        !Number.isSafeInteger(entry.revision)
      ) {
        return yield* logicError(
          journalRevisionMsg("non-contiguous", lastRevision + 1, entry.revision)
        );
      }
      lastRevision = entry.revision;
    }
    for (const entry of entries) {
      const program = yield* decodeWire(entry.program);
      const priorMeta = database.pendingTxMeta;
      database.pendingTxMeta = entry.meta;
      yield* run(program, environment, { database }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            database.pendingTxMeta = priorMeta;
          })
        )
      );
      recordIdempotent(idempotency, entry);
    }
    return lastRevision;
  });

/** Rebuilds a `LogicDatabase` from a checkpoint and subsequent journal entries. */
const replayIntoDatabase = (
  store: JournalStore,
  environment: Record<string, unknown>,
  upToRevision?: number
): Effect.Effect<
  {
    readonly database: LogicDatabase;
    readonly idempotency: Map<string, IdempotencyRecord>;
    readonly retired: Set<string>;
    readonly revision: number;
  },
  EvaluationError
> =>
  Effect.gen(function* () {
    const checkpoint = yield* store.latestCheckpoint(upToRevision);
    let database = new LogicDatabase();
    let revision = 0;
    const idempotency = new Map<string, IdempotencyRecord>();
    if (checkpoint !== undefined) {
      if (
        checkpoint.prollyRoot !== undefined &&
        store.blockStore !== undefined
      ) {
        database = yield* loadDatabaseFromProlly(
          checkpoint.prollyRoot,
          store.blockStore,
          environment
        );
      } else {
        const snapshot = yield* decodeWire(checkpoint.snapshot);
        database = yield* loadDatabase(snapshot, environment);
      }
      if (checkpoint.txHistory !== undefined) {
        const decodedTx = yield* decodeWire(checkpoint.txHistory);
        if (Array.isArray(decodedTx)) {
          database.txLog = [...(decodedTx as readonly TxRecord[])];
          database.nextTxId = database.txLog.reduce(
            (next, record) => Math.max(next, record.tx + 1),
            database.nextTxId
          );
        }
      }
      if (checkpoint.idempotency !== undefined) {
        for (const [key, rec] of Object.entries(checkpoint.idempotency)) {
          idempotency.set(key, rec);
        }
      }
      database.excisions = [...(checkpoint.excisions ?? [])];
      database.nextTxId = Math.max(checkpoint.nextTxId ?? 0, database.nextTxId);
      revision = checkpoint.revision;
    }
    const entries = yield* store.readRange(revision, upToRevision);
    const replayed = yield* applyJournalEntries(
      entries,
      environment,
      database,
      idempotency,
      revision
    );
    if (upToRevision !== undefined && replayed !== upToRevision) {
      return yield* logicError(
        journalRevisionMsg("unavailable", upToRevision, replayed)
      );
    }
    return {
      database,
      idempotency,
      revision: replayed,
      retired: new Set(checkpoint?.retiredReceipts),
    };
  });

/** Opens a `JournaledDatabase` by loading the latest checkpoint in `store` and replaying any subsequent journal entries. */
export const openJournal = (
  store: JournalStore,
  environment: Record<string, unknown>
): Effect.Effect<JournaledDatabase, EvaluationError> =>
  Effect.map(
    replayIntoDatabase(store, environment),
    ({ database, idempotency, revision, retired }) =>
      new JournaledDatabase(
        store,
        environment,
        database,
        revision,
        idempotency,
        retired
      )
  );

/** Opens a read-only SWMR `ReadReplica` hydrated from `store`. */
export const openReadReplica = (
  store: JournalStore,
  environment: Record<string, unknown>,
  upToRevision?: number
): Effect.Effect<ReadReplica, EvaluationError> =>
  Effect.map(
    replayIntoDatabase(store, environment, upToRevision),
    ({ database, idempotency, revision, retired }) =>
      new ReadReplica(
        store,
        environment,
        database,
        revision,
        idempotency,
        retired
      )
  );

const journalRevisionMsg = (kind: string, a: number, b: number): string =>
  `Journal revision (${kind}): ${a} vs ${b}.`;

/** Default in-memory `JournalStore` for tests, workers, and embedded hosts. */
export class MemoryJournalStore implements JournalStore {
  private readonly entries: JournalEntry[] = [];

  private get head(): number | undefined {
    const latest = this.entries.at(-1)?.revision;
    const cp = this.checkpoints.at(-1)?.revision;
    return latest === undefined ? cp : Math.max(latest, cp ?? 0);
  }

  private readonly checkpoints: JournalCheckpoint[] = [];

  append(entry: JournalEntry): Effect.Effect<void, LogicError> {
    return this.persist([entry]);
  }

  appendBatch(
    entries: readonly JournalEntry[]
  ): Effect.Effect<void, LogicError> {
    if (this.append !== MemoryJournalStore.prototype.append) {
      return entries.length === 1
        ? this.append(entries[0] as JournalEntry)
        : atomicBatchRequired();
    }
    return this.persist(entries);
  }

  private persist(
    entries: readonly JournalEntry[]
  ): Effect.Effect<void, LogicError> {
    return Effect.suspend(() => {
      let expected = this.head ?? entries[0]?.baseRevision;
      for (const entry of entries) {
        if (
          entry.baseRevision !== expected ||
          entry.revision !== entry.baseRevision + 1
        ) {
          return logicError("Journal store advanced. Reopen before writing.");
        }
        expected = entry.revision;
      }
      for (const entry of structuredClone(entries)) {
        this.entries.push(entry);
      }
      return Effect.void;
    });
  }

  latestCheckpoint(
    atOrBeforeRevision?: number
  ): Effect.Effect<JournalCheckpoint | undefined, LogicError> {
    return Effect.sync(() =>
      structuredClone(
        selectLatestCheckpoint(this.checkpoints, atOrBeforeRevision)
      )
    );
  }

  readRange(
    afterRevision: number,
    upToRevision?: number
  ): Effect.Effect<readonly JournalEntry[], LogicError> {
    return Effect.sync(() =>
      structuredClone(
        this.entries.filter((entry) =>
          entryInRange(entry.revision, afterRevision, upToRevision)
        )
      )
    );
  }

  saveCheckpoint(
    checkpoint: JournalCheckpoint
  ): Effect.Effect<void, LogicError> {
    return Effect.suspend(() => {
      if (checkpoint.revision < (this.head ?? 0)) {
        return logicError("Stale checkpoint.");
      }
      const stored = structuredClone(checkpoint);
      if (this.checkpoints.at(-1)?.revision === stored.revision) {
        this.checkpoints.pop();
      }
      this.checkpoints.push(stored);
      return Effect.void;
    });
  }

  replaceHistory(
    checkpoint: JournalCheckpoint
  ): Effect.Effect<void, LogicError> {
    return Effect.suspend(() => {
      if (checkpoint.revision !== (this.head ?? 0) + 1) {
        return logicError("Stale excision.");
      }
      const stored = structuredClone(checkpoint);
      this.entries.length = 0;
      this.checkpoints.length = 0;
      this.checkpoints.push(stored);
      return Effect.void;
    });
  }
}

/** Copy-on-write `JournalStore` overlay for forked branches: reads parent history up to `baseRevision` without duplicating checkpoints or WAL entries, and writes all branch commits/checkpoints to `overlay`. */
class ForkedJournalStore implements JournalStore {
  private readonly parent: JournalStore;

  private readonly baseRevision: number;

  private readonly overlay: JournalStore;

  constructor(
    parent: JournalStore,
    baseRevision: number,
    overlay: JournalStore
  ) {
    this.parent = parent;
    this.baseRevision = baseRevision;
    this.overlay = overlay;
  }

  appendBatch(
    entries: readonly JournalEntry[]
  ): Effect.Effect<void, LogicError> {
    return persistBatch(this.overlay, entries);
  }

  get blockStore(): BlockStore | undefined {
    return this.overlay.blockStore ?? this.parent.blockStore;
  }

  append(entry: JournalEntry): Effect.Effect<void, LogicError> {
    return this.overlay.append(entry);
  }

  latestCheckpoint(
    atOrBeforeRevision?: number
  ): Effect.Effect<JournalCheckpoint | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const overlayCp =
        yield* this.overlay.latestCheckpoint(atOrBeforeRevision);
      if (overlayCp !== undefined) {
        return overlayCp;
      }
      return yield* this.parent.latestCheckpoint(
        forkedCheckpointCap(this.baseRevision, atOrBeforeRevision)
      );
    });
  }

  readRange(
    afterRevision: number,
    upToRevision?: number
  ): Effect.Effect<readonly JournalEntry[], LogicError> {
    return Effect.gen({ self: this }, function* () {
      const parentCap = forkedParentReadCap(
        afterRevision,
        this.baseRevision,
        upToRevision
      );
      const parentEntries =
        parentCap >= 0
          ? yield* this.parent.readRange(afterRevision, parentCap)
          : [];
      const overlayEntries = shouldReadOverlay(this.baseRevision, upToRevision)
        ? yield* this.overlay.readRange(
            forkedOverlayAfter(afterRevision, this.baseRevision),
            upToRevision
          )
        : [];
      return [...parentEntries, ...overlayEntries];
    });
  }

  saveCheckpoint(
    checkpoint: JournalCheckpoint
  ): Effect.Effect<void, LogicError> {
    return this.overlay.saveCheckpoint(checkpoint);
  }
}

/** Shared revision-keyed Prolly Merkle root & block-fetch helper. */
class MerkleTracker {
  private cached:
    | { readonly dbRevision: number; readonly root: ProllyRoot }
    | undefined;

  readonly blockStore: BlockStore;

  constructor(blockStore?: BlockStore) {
    this.blockStore = blockStore ?? new MemoryBlockStore();
  }

  invalidate(): void {
    this.cached = undefined;
  }

  rootOf(database: LogicDatabase): Effect.Effect<ProllyRoot, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const dbRev = database.revision;
      if (this.cached !== undefined && this.cached.dbRevision === dbRev) {
        return this.cached.root;
      }
      const root = yield* snapshotDatabaseToProlly(database, this.blockStore);
      this.cached = { dbRevision: dbRev, root };
      return root;
    });
  }

  getBlocks(
    database: LogicDatabase,
    hashes: readonly string[]
  ): Effect.Effect<Readonly<Record<string, ProllyNode>>, LogicError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.rootOf(database);
      const out: Record<string, ProllyNode> = {};
      for (const hash of hashes) {
        const node = yield* this.blockStore.get(hash);
        if (node !== undefined) {
          out[hash] = node;
        }
      }
      return out;
    });
  }
}

/** Shared read-only view, Merkle root cache, and revision state for journaled DBs and replicas. */
class JournalView {
  protected _database: LogicDatabase;

  protected _revision: number;

  protected _retired: Set<string>;

  protected _idempotency: Map<string, IdempotencyRecord>;

  protected _merkle: MerkleTracker;

  readonly store: JournalStore;

  protected readonly environment: Record<string, unknown>;

  constructor(
    store: JournalStore,
    environment: Record<string, unknown>,
    database: LogicDatabase,
    revision: number,
    idempotency: Map<string, IdempotencyRecord> = new Map(),
    retired: Set<string> = new Set()
  ) {
    this.store = store;
    this.environment = environment;
    this._database = database;
    this._revision = revision;
    this._idempotency = idempotency;
    this._retired = retired;
    this._merkle = new MerkleTracker(store.blockStore);
  }

  protected publish(database: LogicDatabase, revision: number): void {
    transferWatchers(this._database, database);
    database.txListeners = this._database.txListeners;
    this._database = database;
    this._revision = revision;
    this._merkle.invalidate();
  }

  /** Looks up the recorded receipt for a previously committed `idempotencyKey`. */
  getReceipt(
    idempotencyKey: string
  ): Effect.Effect<CommitReceipt | undefined, EvaluationError> {
    const rec = this._idempotency.get(idempotencyKey);
    if (rec === undefined) {
      return Effect.succeed(undefined);
    }
    return Effect.map(decodeWire(rec.result), (value) => ({
      idempotencyKey,
      revision: rec.revision,
      value,
    }));
  }

  get database(): LogicDatabase {
    return this._database;
  }

  get env(): Readonly<Record<string, unknown>> {
    return this.environment;
  }

  get revision(): number {
    return this._revision;
  }

  get prollyBlockStore(): BlockStore {
    return this._merkle.blockStore;
  }

  /** Returns the order-independent Prolly Merkle root of the current database state, cached per database revision for O(1) repeated `ProofEnvelope` hashing and sync comparisons. */
  merkleRoot(): Effect.Effect<ProllyRoot, LogicError> {
    return this._merkle.rootOf(this._database);
  }

  /** Fetches content-addressed Prolly nodes by hash for Merkle range sync. */
  getProllyBlocks(
    hashes: readonly string[]
  ): Effect.Effect<Readonly<Record<string, ProllyNode>>, LogicError> {
    return this._merkle.getBlocks(this._database, hashes);
  }

  /** Evaluates a read-only expression against the current database state (queries, `find`, `why`, `proof/*`, `assuming`). Persistent mutations are blocked automatically. */
  read(
    expression: unknown,
    options: Pick<RunOptions, "limits" | "onMetrics"> = {}
  ): Effect.Effect<unknown, EvaluationError> {
    return run(expression, this.environment, {
      ...options,
      database: this._database,
      permissions: { readOnly: true },
    });
  }
}

const atomicBatchRequired = () =>
  logicError("This journal store lacks atomic batch append.");

const persistBatch = (store: JournalStore, entries: readonly JournalEntry[]) =>
  store.appendBatch?.(entries) ??
  (entries.length === 1
    ? store.append(entries[0] as JournalEntry)
    : atomicBatchRequired());

interface Submission {
  readonly options?: CommitOptions;
  readonly program: unknown;
}

/** A `LogicDatabase` backed by an append-only `JournalStore` with: - whole-transaction atomicity (multi-form `begin` rolls back on failure), - optimistic concurrency (`expectedRevision`), - checkpoint compaction (`compact()`), - time-travel reads (`checkout(revision)`), - persistent copy-on-write branching (`fork()`) and merging (`merge()`). */
export class JournaledDatabase extends JournalView {
  private readonly commitMutex = Semaphore.makeUnsafe(1);

  private readonly _listeners = new Set<(report: TxReport) => void>();

  private uncertain = false;

  /** Never continue from a base that storage might already have advanced. */
  private ensureClean(): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (!this.uncertain) {
        return;
      }
      const tail = yield* this.store.readRange(this._revision);
      const cp = yield* this.store.latestCheckpoint();
      if (
        tail.length > 0 ||
        (cp !== undefined && cp.revision > this._revision)
      ) {
        return yield* logicError(
          "Journal write outcome uncertain. Reopen before writing."
        );
      }
      this.uncertain = false;
    });
  }

  private persistAndPublish(
    write: Effect.Effect<void, LogicError>,
    publish: () => void
  ): Effect.Effect<void, LogicError> {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        this.uncertain = true;
        yield* write;
        publish();
        this.uncertain = false;
      })
    );
  }

  /** Replaces the live database state from a verified Prolly Merkle snapshot (used by Raft `InstallSnapshot` catch-up and crash recovery), persisting a compacted checkpoint into `this.store` so subsequent reopens start from the installed snapshot. */
  installProllySnapshot(
    root: ProllyRoot,
    blocks: Readonly<Record<string, ProllyNode>>,
    revision: number
  ): Effect.Effect<void, EvaluationError> {
    return this.commitMutex.withPermit(
      Effect.gen({ self: this }, function* () {
        yield* this.ensureClean();
        if (revision < this._revision) {
          return yield* logicError(
            journalRevisionMsg("stale snapshot", revision, this._revision)
          );
        }
        for (const [hash, node] of Object.entries(blocks)) {
          const verified = yield* verifyProllyBlock(hash, node);
          yield* this._merkle.blockStore.put(hash, verified);
        }
        const restored = yield* loadDatabaseFromProlly(
          root,
          this._merkle.blockStore,
          this.environment
        );
        // Prolly roots cover current data, while audit history belongs to the journal.
        restored.excisions = [...this._database.excisions];
        restored.nextTxId = Math.max(
          restored.nextTxId,
          this._database.nextTxId
        );
        const cp = yield* this.buildCheckpointSnapshot(restored, revision, {});
        yield* this.persistAndPublish(this.store.saveCheckpoint(cp), () =>
          this.publish(restored, revision)
        );
      })
    );
  }

  /** Serialize a transaction and publish only after durable append. A keyed no-op still records a receipt. */
  commit(
    program: unknown,
    options: CommitOptions = {}
  ): Effect.Effect<CommitResult, EvaluationError> {
    return Effect.flatMap(
      this.submit([{ program, options }], false),
      (outcomes) => {
        const exit = outcomes[0] as Exit.Exit<CommitResult, EvaluationError>;
        return Exit.isFailure(exit)
          ? Effect.failCause(exit.cause)
          : Effect.succeed(exit.value);
      }
    );
  }

  private lookupIdempotent(
    idempotencyKey: string,
    programWire: string,
    extra?: ReadonlyMap<string, IdempotencyRecord>
  ): Effect.Effect<CommitResult | undefined, EvaluationError> {
    const prior =
      extra?.get(idempotencyKey) ?? this._idempotency.get(idempotencyKey);
    if (prior === undefined) {
      if (
        this._retired.size > 0 &&
        this._retired.has(sha256Utf8(idempotencyKey))
      ) {
        return logicError("Receipt retired by physical excision.");
      }
      return Effect.succeed(undefined);
    }
    if (prior.programWire !== programWire) {
      return Effect.fail(
        new ConflictError({
          actual: this._revision,
          expected: prior.revision,
          message: journalIdempotencyMsg(idempotencyKey, prior.revision),
        })
      );
    }
    const totalFacts = countBaseFacts(this._database);
    return Effect.map(decodeWire(prior.result), (value) => ({
      changed: false,
      deduplicated: true,
      entry: undefined,
      metrics: { durationMs: 0, steps: 0, totalFacts },
      revision: prior.revision,
      touchedRelations: [],
      txData: [],
      value,
    }));
  }

  private checkTxPreconditions(
    opts: CommitOptions,
    programWire: string | undefined,
    baseRev: number,
    pendingIdempotency: Map<string, IdempotencyRecord>
  ): Effect.Effect<
    Exit.Exit<CommitResult, EvaluationError> | undefined,
    never
  > {
    return Effect.gen({ self: this }, function* () {
      if (opts.idempotencyKey !== undefined && programWire !== undefined) {
        const hitExit = yield* Effect.exit(
          this.lookupIdempotent(
            opts.idempotencyKey,
            programWire,
            pendingIdempotency
          )
        );
        if (Exit.isFailure(hitExit)) {
          return Exit.failCause(hitExit.cause);
        }
        if (hitExit.value !== undefined) {
          return Exit.succeed(hitExit.value);
        }
      }
      if (hasRevisionConflict(opts.expectedRevision, baseRev)) {
        return Exit.fail(
          new ConflictError({
            actual: baseRev,
            expected: opts.expectedRevision as number,
            message: journalRevisionMsg(
              "expected",
              opts.expectedRevision as number,
              baseRev
            ),
          })
        );
      }
      return undefined;
    });
  }

  /** Each successful item sees the previous item. Only the complete group is visible outside the mutex. */
  commitBatch(
    items: readonly Submission[]
  ): Effect.Effect<
    readonly Exit.Exit<CommitResult, EvaluationError>[],
    EvaluationError
  > {
    return this.submit(items, true);
  }

  private submit(
    items: readonly Submission[],
    batch: boolean
  ): Effect.Effect<
    readonly Exit.Exit<CommitResult, EvaluationError>[],
    EvaluationError
  > {
    return Effect.gen({ self: this }, function* () {
      const outcomes: Exit.Exit<CommitResult, EvaluationError>[] = [];
      const reports: TxReport[] = [];
      const published = yield* this.commitMutex.withPermit(
        Effect.gen({ self: this }, function* () {
          yield* this.ensureClean();
          const entries: JournalEntry[] = [];
          const pending = new Map<string, IdempotencyRecord>();
          let database = this._database;
          let revision = this._revision;
          for (const { program, options = {} } of items) {
            const key = options.idempotencyKey;
            const wire = key === undefined ? undefined : stringifyWire(program);
            const pre = yield* this.checkTxPreconditions(
              options,
              wire,
              revision,
              pending
            );
            if (pre !== undefined) {
              outcomes.push(pre);
              continue;
            }
            const candidate = copyOf(database, [], "clone");
            const collected: TxReport[] = [];
            const stop = listenDatabase(candidate, (report) =>
              collected.push(report)
            );
            candidate.pendingTxMeta = structuredClone(options.meta);
            const outcome = yield* Effect.exit(
              runWithMetrics(
                program,
                this.environment,
                buildRunOptions(candidate, options)
              )
            );
            stop();
            candidate.pendingTxMeta = undefined;
            if (Exit.isFailure(outcome)) {
              outcomes.push(Exit.failCause(outcome.cause));
              continue;
            }
            const { metrics, value } = outcome.value;
            const changed = candidate.revision !== database.revision;
            let entry: JournalEntry | undefined;
            if (changed || key !== undefined) {
              entry = buildJournalEntry(
                revision,
                program,
                changed ? undefined : wire,
                value,
                options
              );
              revision = entry.revision;
              entries.push(entry);
              recordIdempotent(pending, entry);
            }
            if (changed) {
              database = candidate;
              for (const report of collected) {
                reports.push(report);
              }
            }
            const touched = new Set(
              collected.flatMap((report) => [...report.touched])
            );
            outcomes.push(
              Exit.succeed({
                changed,
                entry: structuredClone(entry),
                metrics,
                revision,
                touchedRelations: [...touched].sort(),
                txData: collected.flatMap((report) => report.txData),
                value,
              })
            );
          }
          if (entries.length === 0) {
            return;
          }
          const flush = batch
            ? persistBatch(this.store, entries)
            : this.store.append(entries[0] as JournalEntry);
          const changed = database !== this._database;
          yield* this.persistAndPublish(flush, () => {
            this.publish(database, revision);
            for (const [key, record] of pending) {
              this._idempotency.set(key, record);
            }
          });
          return changed ? database : undefined;
        })
      );
      if (published !== undefined) {
        const touched = new Set(
          reports.flatMap((report) => [...report.touched])
        );
        yield* tellWatchers(
          published,
          touched.size === 0 ? undefined : touched
        );
        for (const report of reports) {
          for (const listener of published.txListeners) {
            listener(report);
          }
          for (const listener of this._listeners) {
            listener(report);
          }
        }
      }
      return outcomes;
    });
  }

  /** Saves a checkpoint. History is opt-in. Erasure audit records always survive. */
  compact(
    options: CompactOptions = {}
  ): Effect.Effect<JournalCheckpoint, LogicError> {
    return this.commitMutex.withPermit(
      Effect.gen({ self: this }, function* () {
        yield* this.ensureClean();
        const latest = yield* this.store.latestCheckpoint();
        if (latest !== undefined && latest.revision > this._revision) {
          return yield* logicError("Stale checkpoint.");
        }
        const cp = yield* this.buildCheckpointSnapshot(
          this._database,
          this._revision,
          options
        );
        yield* this.store.saveCheckpoint(cp);
        return structuredClone(cp);
      })
    );
  }

  private buildCheckpointSnapshot(
    database: LogicDatabase,
    revision: number,
    options: CompactOptions,
    retired?: Set<string>
  ): Effect.Effect<JournalCheckpoint, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const isBound = (name: string) => Object.hasOwn(this.environment, name);
      const state =
        this.store.blockStore === undefined || retired !== undefined
          ? { snapshot: encodeWire(yield* saveDatabase(database, { isBound })) }
          : {
              prollyRoot: yield* snapshotDatabaseToProlly(
                database,
                this.store.blockStore,
                { isBound }
              ),
            };
      const retiredKeys = retired ?? this._retired;
      return {
        ...state,
        revision,
        timestampMs: Date.now(),
        nextTxId: database.nextTxId,
        ...(database.excisions.length === 0
          ? {}
          : { excisions: database.excisions }),
        ...(retiredKeys.size === 0
          ? {}
          : { retiredReceipts: [...retiredKeys] }),
        ...(retired === undefined && this._idempotency.size > 0
          ? { idempotency: Object.fromEntries(this._idempotency) }
          : {}),
        ...(options.retainHistory === true
          ? { txHistory: encodeWire(database.txLog) }
          : {}),
      };
    });
  }

  /** Reconstructs an isolated `LogicDatabase` at any historical revision. */
  checkout(
    targetRevision: number
  ): Effect.Effect<LogicDatabase, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      if (targetRevision < 0 || targetRevision > this._revision) {
        return yield* logicError(
          journalRevisionMsg("out of range", targetRevision, this._revision)
        );
      }
      const { database } = yield* replayIntoDatabase(
        this.store,
        this.environment,
        targetRevision
      );
      return database;
    });
  }

  /** Creates an independent copy-on-write branch rooted at the current revision. Shares parent journal history up to `baseRevision` without serializing or reloading a snapshot, and writes new branch commits into `branchStore`. */
  fork(
    name = "branch",
    branchStore: JournalStore = new MemoryJournalStore()
  ): Effect.Effect<Branch, EvaluationError> {
    return this.commitMutex.withPermit(
      Effect.gen({ self: this }, function* () {
        yield* Effect.void;
        const baseRevision = this._revision;
        const forkedDb = copyOf(this._database, [], "clone");
        const cowStore = new ForkedJournalStore(
          this.store,
          baseRevision,
          branchStore
        );
        return {
          baseRevision,
          journal: new JournaledDatabase(
            cowStore,
            this.environment,
            forkedDb,
            baseRevision,
            new Map(this._idempotency),
            new Set(this._retired)
          ),
          name,
        };
      })
    );
  }

  /** Merges all commits made on `branch` since its `baseRevision` into this database as a single atomic transaction, checking optimistic concurrency unless `requireBaseRevision` is false. */
  merge(
    branch: Branch,
    options: Pick<
      CommitOptions,
      "idempotencyKey" | "limits" | "meta" | "permissions"
    > & {
      readonly requireBaseRevision?: boolean;
    } = {}
  ): Effect.Effect<CommitResult, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const entries = yield* branch.journal.store.readRange(
        branch.baseRevision
      );
      const programs = yield* Effect.forEach(entries, (entry) =>
        decodeWire(entry.program)
      );
      const combined =
        programs.length > 1 ? ["begin", ...programs] : (programs[0] ?? null);
      const { requireBaseRevision, ...opts } = options;
      return yield* this.commit(combined, {
        ...opts,
        ...(requireBaseRevision === false
          ? {}
          : { expectedRevision: branch.baseRevision }),
      });
    });
  }

  /** Subscribes a listener to structured `TxReport` deltas emitted after each durably committed fact change. Returns an unsubscribe callback. */
  listen(listener: (report: TxReport) => void): () => void {
    this._listeners.add(listener);
    return () => {
      return this._listeners.delete(listener);
    };
  }

  /** Performs audit-preserving physical excision: permanently scrubs matching facts from the live database, `txLog`, WAL entries, and checkpoints while recording an un-excisable `ExcisionRecord`. */
  excise(
    predicate: (datom: {
      readonly relation: string;
      readonly tuple: Tuple;
      readonly tx?: number;
    }) => boolean,
    reason?: string
  ): Effect.Effect<ExcisionRecord, LogicError> {
    return this.commitMutex.withPermit(
      Effect.gen({ self: this }, function* () {
        yield* this.ensureClean();
        if (this.store.replaceHistory === undefined) {
          return yield* logicError(
            "Physical excision requires atomic history replacement."
          );
        }
        const candidate = copyOf(this._database, [], "clone");
        const record = yield* exciseDatabase(candidate, predicate, reason);
        const prev = yield* this.store.latestCheckpoint();
        const retired = new Set(this._retired);
        for (const key of this._idempotency.keys()) {
          retired.add(sha256Utf8(key));
        }
        const cp = yield* this.buildCheckpointSnapshot(
          candidate,
          this._revision + 1,
          { retainHistory: prev?.txHistory !== undefined },
          retired
        );
        yield* this.persistAndPublish(this.store.replaceHistory(cp), () => {
          this.publish(candidate, cp.revision);
          this._merkle = new MerkleTracker(this.store.blockStore);
          this._idempotency.clear();
          this._retired = retired;
        });
        return record;
      })
    );
  }
}

/** Single-writer, multi-reader (SWMR) read-only replica backed by any shared `JournalStore` (Datomic / SlateDB pattern). Serves Datalog queries, `find`, `why`, `proof/*`, and `assuming` locally in memory with zero writer contention, and tails only new WAL entries via `sync()` into the incremental `weights.ts` engine. */
export class ReadReplica extends JournalView {
  private _lastSyncedAtMs = Date.now();

  private readonly syncMutex = Semaphore.makeUnsafe(1);

  /** A checkpoint can replace history, including facts and receipts already visible here. */
  sync(
    upToRevision?: number
  ): Effect.Effect<ReplicaSyncResult, EvaluationError> {
    return this.syncMutex.withPermit(
      Effect.gen({ self: this }, function* () {
        const fromRevision = this._revision;
        const cp = yield* this.store.latestCheckpoint(upToRevision);
        if (cp !== undefined && cp.revision > fromRevision) {
          const rebuilt = yield* replayIntoDatabase(
            this.store,
            this.environment,
            upToRevision
          );
          if (rebuilt.revision < cp.revision) {
            return yield* logicError(
              journalRevisionMsg(
                "checkpoint disappeared",
                cp.revision,
                rebuilt.revision
              )
            );
          }
          this.publish(rebuilt.database, rebuilt.revision);
          this._idempotency = rebuilt.idempotency;
          this._retired = rebuilt.retired;
        } else {
          const entries = yield* this.store.readRange(
            fromRevision,
            upToRevision
          );
          if (entries.length > 0) {
            const candidate = copyOf(this._database, [], "clone");
            const receipts = new Map(this._idempotency);
            const revision = yield* applyJournalEntries(
              entries,
              this.environment,
              candidate,
              receipts,
              fromRevision
            );
            this.publish(candidate, revision);
            this._idempotency = receipts;
          }
        }
        this._lastSyncedAtMs = Date.now();
        return {
          appliedEntries: this._revision - fromRevision,
          fromRevision,
          toRevision: this._revision,
        };
      })
    );
  }

  get lastSyncedAtMs(): number {
    return this._lastSyncedAtMs;
  }

  get stalenessMs(): number {
    return Math.max(0, Date.now() - this._lastSyncedAtMs);
  }

  private syncIfNeeded(
    options: ReplicaReadOptions
  ): Effect.Effect<
    { readonly fallback: boolean; readonly reason?: string },
    EvaluationError
  > {
    return Effect.gen({ self: this }, function* () {
      const consistency = options.consistency ?? "eventual";
      const needSync =
        consistency === "strong" ||
        (options.maxStalenessMs !== undefined &&
          this.stalenessMs > options.maxStalenessMs) ||
        (options.minRevision !== undefined &&
          this._revision < options.minRevision);
      if (!needSync) {
        return { fallback: false };
      }
      const syncExit = yield* Effect.exit(this.sync());
      if (Exit.isFailure(syncExit)) {
        if (options.allowFallback === true) {
          return { fallback: true, reason: "store_unavailable" };
        }
        return yield* Effect.failCause(syncExit.cause);
      }
      if (
        options.minRevision !== undefined &&
        this._revision < options.minRevision
      ) {
        if (options.allowFallback === true) {
          return { fallback: true, reason: "min_revision_not_reached" };
        }
        return yield* logicError(
          journalRevisionMsg(
            "behind minRevision",
            this._revision,
            options.minRevision
          )
        );
      }
      return { fallback: false };
    });
  }

  /** Evaluates a read-only expression with per-request `strong` / `eventual` consistency, `maxStalenessMs`, `minRevision`, and optional graceful last-known-good fallback diagnostics. */
  readWithConsistency(
    expression: unknown,
    options: ReplicaReadOptions = {}
  ): Effect.Effect<ReplicaReadResult, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const consistency = options.consistency ?? "eventual";
      const syncStatus = yield* this.syncIfNeeded(options);
      const readOpts = {
        ...(options.limits === undefined ? {} : { limits: options.limits }),
        ...(options.onMetrics === undefined
          ? {}
          : { onMetrics: options.onMetrics }),
      };
      const { revision, stalenessMs } = this;
      const value = yield* this.read(expression, readOpts);
      return {
        consistency,
        consistencyFallback: syncStatus.fallback,
        ...(syncStatus.reason === undefined
          ? {}
          : { fallbackReason: syncStatus.reason }),
        revision,
        stalenessMs,
        value,
      };
    });
  }
}
