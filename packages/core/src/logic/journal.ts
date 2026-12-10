/**
 * Append-only revisioned journal with optimistic concurrency, checkpoints, and copy-on-write branching.
 */

import { Effect, Exit, Semaphore } from "effect";
import { ConflictError, LogicError } from "@/errors/evaluation";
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
  ensureSpinesHydrated,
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
} from "@/logic/prolly";
import { loadDatabase, saveDatabase } from "@/logic/snapshot";
import { journalIdempotencyMsg } from "@/logic/terms";
import {
  beginDeferredWatch,
  type DeferredWatch,
  flushDeferredWatch,
  takeDeferredWatch,
  transferWatchers,
} from "@/logic/watch";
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
  /** Persisted idempotency receipts up to `revision` so dedup survives compaction. */
  readonly idempotency?: Readonly<Record<string, IdempotencyRecord>>;
  /** Content-addressed Prolly Merkle root when backed by a `BlockStore`. */
  readonly prollyRoot?: ProllyRoot;
  readonly revision: number;
  /** Wire-encoded Lion snapshot program produced by `saveDatabase` (legacy/in-memory fallback). */
  readonly snapshot?: unknown;
  readonly timestampMs: number;
  /** Opt-in wire-encoded `TxRecord[]` history preserved across compaction when `retainHistory: true` (scrubbed by `excise`). */
  readonly txHistory?: unknown;
}

export interface JournalStore {
  readonly append: (entry: JournalEntry) => Effect.Effect<void, LogicError>;
  /** Optional group-commit batch append (falls back to sequential `append`). */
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
  value: unknown,
  opts: CommitOptions
): { readonly encodedResult: unknown; readonly entry: JournalEntry } => {
  const encodedResult =
    opts.idempotencyKey === undefined ? undefined : encodeWire(value);
  const entry: JournalEntry = {
    baseRevision: baseRev,
    ...(opts.idempotencyKey === undefined
      ? {}
      : { idempotencyKey: opts.idempotencyKey }),
    ...(opts.meta === undefined ? {} : { meta: opts.meta }),
    program: encodeWire(program),
    ...(opts.idempotencyKey === undefined ? {} : { result: encodedResult }),
    revision: baseRev + 1,
    timestampMs: Date.now(),
  };
  return { encodedResult, entry };
};

const recordIdempotent = (
  target: Map<string, IdempotencyRecord>,
  idempotencyKey: string | undefined,
  programWire: string | undefined,
  encodedResult: unknown,
  revision: number
): void => {
  if (idempotencyKey !== undefined && programWire !== undefined) {
    target.set(idempotencyKey, {
      programWire,
      result: encodedResult,
      revision,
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
  idempotency?: Map<string, IdempotencyRecord>
): Effect.Effect<number | undefined, EvaluationError> =>
  Effect.gen(function* () {
    let lastRevision: number | undefined;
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
      if (idempotency !== undefined && entry.idempotencyKey !== undefined) {
        idempotency.set(entry.idempotencyKey, {
          programWire: JSON.stringify(entry.program),
          result: entry.result,
          revision: entry.revision,
        });
      }
      lastRevision = entry.revision;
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
          let maxTx = 0;
          for (const rec of database.txLog) {
            if (rec.tx > maxTx) {
              maxTx = rec.tx;
            }
          }
          if (maxTx >= database.nextTxId) {
            database.nextTxId = maxTx + 1;
          }
        }
      }
      if (checkpoint.idempotency !== undefined) {
        for (const [key, rec] of Object.entries(checkpoint.idempotency)) {
          idempotency.set(key, rec);
        }
      }
      revision = checkpoint.revision;
    }
    const entries = yield* store.readRange(revision, upToRevision);
    const replayed = yield* applyJournalEntries(
      entries,
      environment,
      database,
      idempotency
    );
    return { database, idempotency, revision: replayed ?? revision };
  });

/** Opens a `JournaledDatabase` by loading the latest checkpoint in `store` and replaying any subsequent journal entries. */
export const openJournal = (
  store: JournalStore,
  environment: Record<string, unknown>
): Effect.Effect<JournaledDatabase, EvaluationError> =>
  Effect.map(
    replayIntoDatabase(store, environment),
    ({ database, idempotency, revision }) =>
      new JournaledDatabase(store, environment, database, revision, idempotency)
  );

/** Opens a read-only SWMR `ReadReplica` hydrated from `store`. */
export const openReadReplica = (
  store: JournalStore,
  environment: Record<string, unknown>,
  upToRevision?: number
): Effect.Effect<ReadReplica, EvaluationError> =>
  Effect.map(
    replayIntoDatabase(store, environment, upToRevision),
    ({ database, idempotency, revision }) =>
      new ReadReplica(store, environment, database, revision, idempotency)
  );

const journalRevisionMsg = (kind: string, a: number, b: number): string =>
  `Journal revision (${kind}): ${a} vs ${b}.`;

/** Default in-memory `JournalStore` for tests, workers, and embedded hosts. */
export class MemoryJournalStore implements JournalStore {
  private readonly entries: JournalEntry[] = [];

  private readonly checkpoints: JournalCheckpoint[] = [];

  append(entry: JournalEntry): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      this.entries.push(entry);
    });
  }

  latestCheckpoint(
    atOrBeforeRevision?: number
  ): Effect.Effect<JournalCheckpoint | undefined, LogicError> {
    return Effect.sync(() =>
      selectLatestCheckpoint(this.checkpoints, atOrBeforeRevision)
    );
  }

  readRange(
    afterRevision: number,
    upToRevision?: number
  ): Effect.Effect<readonly JournalEntry[], LogicError> {
    return Effect.sync(() =>
      this.entries.filter((entry) =>
        entryInRange(entry.revision, afterRevision, upToRevision)
      )
    );
  }

  saveCheckpoint(
    checkpoint: JournalCheckpoint
  ): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      this.checkpoints.push(checkpoint);
    });
  }

  replaceHistory(
    checkpoint: JournalCheckpoint
  ): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      this.entries.length = 0;
      this.checkpoints.length = 0;
      return this.checkpoints.push(checkpoint);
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

  protected readonly _idempotency: Map<string, IdempotencyRecord>;

  protected readonly _merkle: MerkleTracker;

  readonly store: JournalStore;

  protected readonly environment: Record<string, unknown>;

  constructor(
    store: JournalStore,
    environment: Record<string, unknown>,
    database: LogicDatabase,
    revision: number,
    idempotency: Map<string, IdempotencyRecord> = new Map()
  ) {
    this.store = store;
    this.environment = environment;
    this._database = database;
    this._revision = revision;
    this._idempotency = idempotency;
    this._merkle = new MerkleTracker(store.blockStore);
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

/** A `LogicDatabase` backed by an append-only `JournalStore` with: - whole-transaction atomicity (multi-form `begin` rolls back on failure), - optimistic concurrency (`expectedRevision`), - checkpoint compaction (`compact()`), - time-travel reads (`checkout(revision)`), - persistent copy-on-write branching (`fork()`) and merging (`merge()`). */
export class JournaledDatabase extends JournalView {
  private readonly commitMutex = Semaphore.makeUnsafe(1);

  private readonly _listeners = new Set<(report: TxReport) => void>();

  private _dirty = false;

  private runSerializedTx(
    runBody: (
      reports: TxReport[]
    ) => Effect.Effect<
      { readonly committed: boolean; readonly value: unknown },
      EvaluationError
    >
  ): Effect.Effect<unknown, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const reports: TxReport[] = [];
      let deferred: DeferredWatch | undefined;
      let dbForNotify = this._database;
      const outcome = yield* this.commitMutex.withPermit(
        Effect.gen({ self: this }, function* () {
          beginDeferredWatch(this._database);
          return yield* runBody(reports).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                dbForNotify = this._database;
                deferred = takeDeferredWatch(dbForNotify);
              })
            )
          );
        })
      );
      if (outcome.committed) {
        yield* flushDeferredWatch(dbForNotify, deferred);
        for (const report of reports) {
          for (const listener of this._listeners) {
            listener(report);
          }
        }
      }
      return outcome.value;
    });
  }

  /** Replaces the live database state from a verified Prolly Merkle snapshot (used by Raft `InstallSnapshot` catch-up and crash recovery), persisting a compacted checkpoint into `this.store` so subsequent reopens start from the installed snapshot. */
  installProllySnapshot(
    root: ProllyRoot,
    blocks: Readonly<Record<string, ProllyNode>>,
    revision: number
  ): Effect.Effect<void, EvaluationError> {
    return this.commitMutex.withPermit(
      Effect.gen({ self: this }, function* () {
        for (const [hash, node] of Object.entries(blocks)) {
          yield* this._merkle.blockStore.put(hash, node);
          if (this.store.blockStore !== undefined) {
            yield* this.store.blockStore.put(hash, node);
          }
        }
        const prevDb = this._database;
        const restored = yield* loadDatabaseFromProlly(
          root,
          this._merkle.blockStore,
          this.environment
        );
        this._database = restored;
        transferWatchers(prevDb, restored);
        this._revision = Math.max(this._revision, revision);
        this._merkle.invalidate();
        return yield* this.writeCheckpoint({});
      })
    );
  }

  private ensureClean(): Effect.Effect<void, EvaluationError> {
    if (!this._dirty) {
      return Effect.void;
    }
    return Effect.gen({ self: this }, function* () {
      yield* this.replayWithPending([]);
      this._dirty = false;
    });
  }

  private restoreDatabaseSnapshot(snapshot: LogicDatabase): void {
    const prevDb = this._database;
    this._database = snapshot;
    transferWatchers(prevDb, snapshot);
    this._merkle.invalidate();
  }

  private persistEntries(
    entries: readonly JournalEntry[],
    nextRev: number,
    useBatch = false,
    rollbackSnapshot?: LogicDatabase
  ): Effect.Effect<void, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const flush =
        useBatch && this.store.appendBatch !== undefined
          ? this.store.appendBatch(entries)
          : entries.length === 1
            ? this.store.append(entries[0] as JournalEntry)
            : Effect.gen({ self: this }, function* () {
                for (const entry of entries) {
                  yield* this.store.append(entry);
                }
              });
      const flushExit = yield* Effect.exit(flush);
      if (Exit.isFailure(flushExit)) {
        if (rollbackSnapshot === undefined) {
          this._dirty = true;
          const rb = yield* Effect.exit(this.replayWithPending([]));
          if (Exit.isSuccess(rb)) {
            this._dirty = false;
          }
        } else {
          this.restoreDatabaseSnapshot(rollbackSnapshot);
          this._dirty = false;
        }
        return yield* Effect.failCause(flushExit.cause);
      }
      this._revision = nextRev;
    });
  }

  /** Evaluates `program` as an atomic transaction. - Serializes concurrent commits per journal instance. - Deduplicates retries by `idempotencyKey`. - Checks `expectedRevision` before mutating. - If `program` or `store.append` fails, rolls back to the pre-commit state and suppresses uncommitted watcher notifications. - If the database changed, appends one wire-encoded `JournalEntry` and advances `revision`. */
  commit(
    program: unknown,
    options: CommitOptions = {}
  ): Effect.Effect<CommitResult, EvaluationError> {
    return Effect.map(
      this.runSerializedTx((reports) =>
        Effect.gen({ self: this }, function* () {
          yield* this.ensureClean();
          const pendingIdempotency = new Map<string, IdempotencyRecord>();
          const rollbackSnapshot =
            this._database.spines.size === 0
              ? copyOf(this._database, [], "clone")
              : undefined;
          const { entry, exit, txReports } = yield* this.executeTx(
            program,
            options,
            this._revision,
            [],
            pendingIdempotency,
            rollbackSnapshot
          );
          if (Exit.isFailure(exit)) {
            return yield* Effect.failCause(exit.cause);
          }
          if (entry !== undefined) {
            yield* this.persistEntries(
              [entry],
              entry.revision,
              false,
              rollbackSnapshot
            );
          }
          for (const [key, rec] of pendingIdempotency) {
            this._idempotency.set(key, rec);
          }
          for (const report of txReports) {
            reports.push(report);
          }
          return { committed: entry !== undefined, value: exit.value };
        })
      ),
      (value) => value as CommitResult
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

  private replayWithPending(
    pendingEntries: readonly JournalEntry[]
  ): Effect.Effect<void, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const prevDb = this._database;
      const restored = yield* replayIntoDatabase(
        this.store,
        this.environment,
        this._revision
      );
      this._database = restored.database;
      transferWatchers(prevDb, restored.database);
      this._merkle.invalidate();
      return yield* applyJournalEntries(
        pendingEntries,
        this.environment,
        this._database
      );
    });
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

  private executeTx(
    program: unknown,
    opts: CommitOptions,
    baseRev: number,
    pendingEntries: readonly JournalEntry[],
    pendingIdempotency: Map<string, IdempotencyRecord>,
    rollbackSnapshot?: LogicDatabase
  ): Effect.Effect<
    {
      readonly entry?: JournalEntry;
      readonly exit: Exit.Exit<CommitResult, EvaluationError>;
      readonly txReports: readonly TxReport[];
    },
    EvaluationError
  > {
    return Effect.gen({ self: this }, function* () {
      const programWire =
        opts.idempotencyKey === undefined ? undefined : stringifyWire(program);
      const pre = yield* this.checkTxPreconditions(
        opts,
        programWire,
        baseRev,
        pendingIdempotency
      );
      if (pre !== undefined) {
        return { exit: pre, txReports: [] };
      }
      const dbRevBefore = this._database.revision;
      const collectedTxData: TxDatom[] = [];
      const collectedReports: TxReport[] = [];
      const collectedTouched = new Set<string>();
      const stopListen = listenDatabase(this._database, (report) => {
        collectedReports.push(report);
        for (const datom of report.txData) {
          collectedTxData.push(datom);
        }
        for (const rel of report.touched) {
          collectedTouched.add(rel);
        }
      });
      const priorMeta = this._database.pendingTxMeta;
      this._database.pendingTxMeta = opts.meta;
      const outcome = yield* Effect.exit(
        runWithMetrics(
          program,
          this.environment,
          buildRunOptions(this._database, opts)
        )
      );
      this._database.pendingTxMeta = priorMeta;
      stopListen();
      if (Exit.isFailure(outcome)) {
        if (this._database.revision !== dbRevBefore) {
          if (rollbackSnapshot === undefined) {
            yield* this.replayWithPending(pendingEntries);
          } else {
            this.restoreDatabaseSnapshot(rollbackSnapshot);
          }
        }
        return { exit: Exit.failCause(outcome.cause), txReports: [] };
      }
      const { metrics, value } = outcome.value;
      if (this._database.revision === dbRevBefore) {
        recordIdempotent(
          pendingIdempotency,
          opts.idempotencyKey,
          programWire,
          encodeWire(value),
          baseRev
        );
        return {
          exit: Exit.succeed({
            changed: false,
            entry: undefined,
            metrics,
            revision: baseRev,
            touchedRelations: [],
            txData: [],
            value,
          }),
          txReports: [],
        };
      }
      const { encodedResult, entry } = buildJournalEntry(
        baseRev,
        program,
        value,
        opts
      );
      recordIdempotent(
        pendingIdempotency,
        opts.idempotencyKey,
        programWire,
        encodedResult,
        entry.revision
      );
      return {
        entry,
        exit: Exit.succeed({
          changed: true,
          entry,
          metrics,
          revision: entry.revision,
          touchedRelations: [...collectedTouched].sort(),
          txData: collectedTxData,
          value,
        }),
        txReports: collectedReports,
      };
    });
  }

  /** Executes a group of transactions sequentially in memory (preserving per-item `expectedRevision` OCC and atomic rollback on individual failure) and flushes all committed entries in one batched WAL write (`appendBatch`), rolling back memory if durable persistence fails. */
  commitBatch(
    items: readonly {
      readonly options?: CommitOptions;
      readonly program: unknown;
    }[]
  ): Effect.Effect<
    readonly Exit.Exit<CommitResult, EvaluationError>[],
    EvaluationError
  > {
    return Effect.map(
      this.runSerializedTx((reports) =>
        Effect.gen({ self: this }, function* () {
          yield* this.ensureClean();
          const outcomes: Exit.Exit<CommitResult, EvaluationError>[] = [];
          const pendingEntries: JournalEntry[] = [];
          const pendingIdempotency = new Map<string, IdempotencyRecord>();
          let nextRev = this._revision;
          const batchRollbackSnapshot =
            this._database.spines.size === 0
              ? copyOf(this._database, [], "clone")
              : undefined;
          for (const item of items) {
            const itemRollbackSnapshot =
              this._database.spines.size === 0
                ? copyOf(this._database, [], "clone")
                : undefined;
            const res = yield* this.executeTx(
              item.program,
              item.options ?? {},
              nextRev,
              pendingEntries,
              pendingIdempotency,
              itemRollbackSnapshot
            );
            outcomes.push(res.exit);
            if (res.entry !== undefined) {
              pendingEntries.push(res.entry);
              for (const report of res.txReports) {
                reports.push(report);
              }
              nextRev = res.entry.revision;
            }
          }
          if (pendingEntries.length > 0) {
            yield* this.persistEntries(
              pendingEntries,
              nextRev,
              true,
              batchRollbackSnapshot
            );
          }
          for (const [key, rec] of pendingIdempotency) {
            this._idempotency.set(key, rec);
          }
          return { committed: pendingEntries.length > 0, value: outcomes };
        })
      ),
      (value) => value as readonly Exit.Exit<CommitResult, EvaluationError>[]
    );
  }

  /** Saves a compacted checkpoint at the current revision. When `store` exposes a content-addressed `blockStore`, writes an incremental structurally shared Prolly checkpoint instead of a monolithic JSON blob. Pass `{ retainHistory: true }` to persist `db/tx-log` metadata and historical retractions across reopen. */
  compact(
    options: CompactOptions = {}
  ): Effect.Effect<JournalCheckpoint, LogicError> {
    return this.commitMutex.withPermit(this.writeCheckpoint(options));
  }

  private buildCheckpointSnapshot(
    options: {
      readonly idempotency?: Readonly<Record<string, IdempotencyRecord>>;
      readonly txHistory?: unknown;
    } = {}
  ): Effect.Effect<JournalCheckpoint, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const isBound = (name: string) => Object.hasOwn(this.environment, name);
      const idempotency = options.idempotency;
      const txHistory = options.txHistory;
      if (this.store.blockStore === undefined) {
        const snapshot = yield* saveDatabase(this._database, { isBound });
        return {
          ...(idempotency === undefined ? {} : { idempotency }),
          revision: this._revision,
          snapshot: encodeWire(snapshot),
          timestampMs: Date.now(),
          ...(txHistory === undefined ? {} : { txHistory }),
        };
      }
      const prollyRoot = yield* snapshotDatabaseToProlly(
        this._database,
        this.store.blockStore,
        { isBound }
      );
      return {
        ...(idempotency === undefined ? {} : { idempotency }),
        prollyRoot,
        revision: this._revision,
        timestampMs: Date.now(),
        ...(txHistory === undefined ? {} : { txHistory }),
      };
    });
  }

  private writeCheckpoint(
    options: CompactOptions = {}
  ): Effect.Effect<JournalCheckpoint, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const idempotency =
        this._idempotency.size === 0
          ? undefined
          : Object.fromEntries(this._idempotency);
      const txHistory =
        options.retainHistory === true
          ? encodeWire(this._database.txLog)
          : undefined;
      const checkpoint = yield* this.buildCheckpointSnapshot({
        ...(idempotency === undefined ? {} : { idempotency }),
        ...(txHistory === undefined ? {} : { txHistory }),
      });
      yield* this.store.saveCheckpoint(checkpoint);
      return checkpoint;
    });
  }

  /** Reconstructs an isolated `LogicDatabase` at any historical revision. */
  checkout(
    targetRevision: number
  ): Effect.Effect<LogicDatabase, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      if (targetRevision < 0 || targetRevision > this._revision) {
        return yield* Effect.fail(
          new LogicError({
            message: journalRevisionMsg(
              "out of range",
              targetRevision,
              this._revision
            ),
          })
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
        yield* ensureSpinesHydrated(this._database);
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
            new Map(this._idempotency)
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
      let combined: unknown = null;
      if (programs.length === 1) {
        combined = programs[0];
      } else if (programs.length > 1) {
        combined = ["begin", ...programs];
      }
      const expectedRevision =
        options.requireBaseRevision === false ? undefined : branch.baseRevision;
      return yield* this.commit(combined, {
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
        ...(options.idempotencyKey === undefined
          ? {}
          : { idempotencyKey: options.idempotencyKey }),
        ...(options.limits === undefined ? {} : { limits: options.limits }),
        ...(options.meta === undefined ? {} : { meta: options.meta }),
        ...(options.permissions === undefined
          ? {}
          : { permissions: options.permissions }),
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
        const record = yield* exciseDatabase(this._database, predicate, reason);
        this._revision += 1;
        this._merkle.invalidate();
        const prevCheckpoint = yield* this.store.latestCheckpoint();
        const scrubbedTxHistory =
          prevCheckpoint !== undefined && prevCheckpoint.txHistory !== undefined
            ? encodeWire(this._database.txLog)
            : undefined;
        const checkpoint = yield* this.buildCheckpointSnapshot({
          ...(scrubbedTxHistory === undefined
            ? {}
            : { txHistory: scrubbedTxHistory }),
        });
        if (this.store.replaceHistory === undefined) {
          yield* this.store.saveCheckpoint(checkpoint);
        } else {
          yield* this.store.replaceHistory(checkpoint);
        }
        return record;
      })
    );
  }
}

/** Single-writer, multi-reader (SWMR) read-only replica backed by any shared `JournalStore` (Datomic / SlateDB pattern). Serves Datalog queries, `find`, `why`, `proof/*`, and `assuming` locally in memory with zero writer contention, and tails only new WAL entries via `sync()` into the incremental `weights.ts` engine. */
export class ReadReplica extends JournalView {
  private _lastSyncedAtMs = Date.now();

  /** Incrementally pulls newly committed WAL entries past `revision` and applies them to the local `LogicDatabase`. */
  sync(
    upToRevision?: number
  ): Effect.Effect<ReplicaSyncResult, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const fromRevision = this._revision;
      const entries = yield* this.store.readRange(fromRevision, upToRevision);
      const replayed = yield* applyJournalEntries(
        entries,
        this.environment,
        this._database,
        this._idempotency
      );
      const nextRev = replayed ?? fromRevision;
      const cp = yield* this.store.latestCheckpoint(upToRevision);
      if (cp !== undefined && cp.revision > nextRev) {
        const rebuilt = yield* replayIntoDatabase(
          this.store,
          this.environment,
          upToRevision
        );
        this._database = rebuilt.database;
        this._revision = rebuilt.revision;
        this._lastSyncedAtMs = Date.now();
        return {
          appliedEntries: rebuilt.revision - fromRevision,
          fromRevision,
          toRevision: this._revision,
        };
      }
      this._revision = nextRev;
      this._lastSyncedAtMs = Date.now();
      return {
        appliedEntries: entries.length,
        fromRevision,
        toRevision: this._revision,
      };
    });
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
        return yield* Effect.fail(
          new LogicError({
            message: journalRevisionMsg(
              "behind minRevision",
              this._revision,
              options.minRevision
            ),
          })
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
      const value = yield* this.read(expression, readOpts);
      return {
        consistency,
        consistencyFallback: syncStatus.fallback,
        ...(syncStatus.reason === undefined
          ? {}
          : { fallbackReason: syncStatus.reason }),
        revision: this._revision,
        stalenessMs: this.stalenessMs,
        value,
      };
    });
  }
}
