// Generated from specs/journal.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Append-only revisioned journal with optimistic concurrency, checkpoints, and copy-on-write branching.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] hasRevisionConflict detects revision mismatch iff expected differs from current (proved: true, proof/valid?: true)
 */

import { Effect, Exit } from "effect";
import { ConflictError, LogicError } from "@/errors/evaluation";
import { run, type RunOptions, runWithMetrics } from "@/evaluation/evaluate";
import type { DatabasePermissions, ExecutionLimits, ExecutionMetrics } from "@/evaluation/sandbox";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import { copyOf, exciseDatabase, type ExcisionRecord, listenDatabase, LogicDatabase, type TxDatom, type TxReport } from "@/logic/database";
import { entryInRange, forkedCheckpointCap, forkedOverlayAfter, forkedParentReadCap, hasRevisionConflict, shouldReadOverlay } from "@/logic/journal-kernel";
import type { Tuple } from "@/logic/model";
import { type BlockStore, loadDatabaseFromProlly, MemoryBlockStore, type ProllyNode, type ProllyRoot, snapshotDatabaseToProlly } from "@/logic/prolly";
import { loadDatabase, saveDatabase } from "@/logic/snapshot";
import type { EvaluationError } from "@/types/evaluation";

export interface JournalEntry {
  readonly baseRevision: number;
  readonly meta?: Readonly<Record<string, unknown>>;
  /** Wire-encoded Lion program that reproduces this transaction's mutations. */
  readonly program: unknown;
  readonly revision: number;
  readonly timestampMs: number;
}

export interface JournalCheckpoint {
  /** Content-addressed Prolly Merkle root when backed by a `BlockStore`. */
  readonly prollyRoot?: ProllyRoot;
  readonly revision: number;
  /** Wire-encoded Lion snapshot program produced by `saveDatabase` (legacy/in-memory fallback). */
  readonly snapshot?: unknown;
  readonly timestampMs: number;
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
  readonly limits?: ExecutionLimits;
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly permissions?: DatabasePermissions;
}

export interface CommitResult {
  readonly changed: boolean;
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

export const selectLatestCheckpoint = <T extends { readonly revision: number }>(checkpoints: readonly T[], atOrBeforeRevision?: number): T | undefined => {
  let best: T | undefined;
  for (const cp of checkpoints) {
    if (((atOrBeforeRevision === undefined) || (cp.revision <= atOrBeforeRevision)) && ((best === undefined) || (cp.revision > best.revision))) {
      best = cp;
    }
  }
  return best;
};

/** Shallow-clones a `LogicDatabase`'s base relations, schemas, persisted definitions, facts, rules, and invariants without snapshot serialization. */
const cloneDatabase = (source: LogicDatabase): LogicDatabase =>
  copyOf(source, [], true);

const applyJournalEntries = (entries: readonly JournalEntry[], environment: Record<string, unknown>, database: LogicDatabase): Effect.Effect<number | undefined, EvaluationError> =>
  Effect.gen(function* () {
  let lastRevision: number | undefined;
  for (const entry of entries) {
    const program = yield* decodeWire(entry.program);
    const priorMeta = database.pendingTxMeta;
    database.pendingTxMeta = entry.meta;
    yield* (run(program, environment, { database })).pipe(Effect.ensuring(Effect.sync((() => {
  database.pendingTxMeta = priorMeta;
}))));
    lastRevision = entry.revision;
  }
  return lastRevision;
});

/** Rebuilds a `LogicDatabase` from a checkpoint and subsequent journal entries. */
const replayIntoDatabase = (store: JournalStore, environment: Record<string, unknown>, upToRevision?: number): Effect.Effect<
  { readonly database: LogicDatabase; readonly revision: number },
  EvaluationError
> =>
  Effect.gen(function* () {
  const checkpoint = yield* store.latestCheckpoint(upToRevision);
  let database = new LogicDatabase();
  let revision = 0;
  if (checkpoint !== undefined) {
    if ((checkpoint.prollyRoot !== undefined) && (store.blockStore !== undefined)) {
      database = yield* loadDatabaseFromProlly(checkpoint.prollyRoot, store.blockStore, environment);
    } else {
      const snapshot = yield* decodeWire(checkpoint.snapshot);
      database = yield* loadDatabase(snapshot, environment);
    }
    revision = checkpoint.revision;
  }
  const entries = yield* store.readRange(revision, upToRevision);
  const replayed = yield* applyJournalEntries(entries, environment, database);
  return { database, "revision": replayed ?? revision };
});

/** Opens a `JournaledDatabase` by loading the latest checkpoint in `store` and replaying any subsequent journal entries. */
export const openJournal = (store: JournalStore, environment: Record<string, unknown>): Effect.Effect<JournaledDatabase, EvaluationError> =>
  Effect.map(replayIntoDatabase(store, environment), (({ database, revision }) => new JournaledDatabase(store, environment, database, revision)));

/** Opens a read-only SWMR `ReadReplica` hydrated from `store`. */
export const openReadReplica = (store: JournalStore, environment: Record<string, unknown>, upToRevision?: number): Effect.Effect<ReadReplica, EvaluationError> =>
  Effect.map(replayIntoDatabase(store, environment, upToRevision), (({ database, revision }) => new ReadReplica(store, environment, database, revision)));

/** Default in-memory `JournalStore` for tests, workers, and embedded hosts. */
export class MemoryJournalStore implements JournalStore {
  private readonly entries: JournalEntry[] = [];

  private readonly checkpoints: JournalCheckpoint[] = [];

  append(entry: JournalEntry): Effect.Effect<void, LogicError> {
    return Effect.sync((() => {
  this.entries.push(entry);
}));
  }

  latestCheckpoint(atOrBeforeRevision?: number): Effect.Effect<JournalCheckpoint | undefined, LogicError> {
    return Effect.sync((() => selectLatestCheckpoint(this.checkpoints, atOrBeforeRevision)));
  }

  readRange(afterRevision: number, upToRevision?: number): Effect.Effect<readonly JournalEntry[], LogicError> {
    return Effect.sync((() => this.entries.filter(((entry) => entryInRange(entry.revision, afterRevision, upToRevision)))));
  }

  saveCheckpoint(checkpoint: JournalCheckpoint): Effect.Effect<void, LogicError> {
    return Effect.sync((() => {
  this.checkpoints.push(checkpoint);
}));
  }

  replaceHistory(checkpoint: JournalCheckpoint): Effect.Effect<void, LogicError> {
    return Effect.sync((() => {
  this.entries.length = 0;
  this.checkpoints.length = 0;
  return this.checkpoints.push(checkpoint);
}));
  }
}

/** Copy-on-write `JournalStore` overlay for forked branches: reads parent history up to `baseRevision` without duplicating checkpoints or WAL entries, and writes all branch commits/checkpoints to `overlay`. */
class ForkedJournalStore implements JournalStore {
  private readonly parent: JournalStore;

  private readonly baseRevision: number;

  private readonly overlay: JournalStore;

  constructor(parent: JournalStore, baseRevision: number, overlay: JournalStore) {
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

  latestCheckpoint(atOrBeforeRevision?: number): Effect.Effect<JournalCheckpoint | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
  const overlayCp = yield* this.overlay.latestCheckpoint(atOrBeforeRevision);
  if (overlayCp !== undefined) {
    return overlayCp;
  }
  return yield* this.parent.latestCheckpoint(forkedCheckpointCap(this.baseRevision, atOrBeforeRevision));
});
  }

  readRange(afterRevision: number, upToRevision?: number): Effect.Effect<readonly JournalEntry[], LogicError> {
    return Effect.gen({ self: this }, function* () {
  const parentCap = forkedParentReadCap(afterRevision, this.baseRevision, upToRevision);
  const parentEntries = parentCap >= 0 ? (yield* this.parent.readRange(afterRevision, parentCap)) : [];
  const overlayEntries = shouldReadOverlay(this.baseRevision, upToRevision) ? (yield* this.overlay.readRange(forkedOverlayAfter(afterRevision, this.baseRevision), upToRevision)) : [];
  return [...(parentEntries), ...(overlayEntries)];
});
  }

  saveCheckpoint(checkpoint: JournalCheckpoint): Effect.Effect<void, LogicError> {
    return this.overlay.saveCheckpoint(checkpoint);
  }
}

/** Shared revision-keyed Prolly Merkle root & block-fetch helper. */
class MerkleTracker {
  private cached: | { readonly dbRevision: number; readonly root: ProllyRoot }
    | undefined;

  readonly blockStore: BlockStore = new MemoryBlockStore();

  invalidate(): void {
    this.cached = undefined;
  }

  rootOf(database: LogicDatabase): Effect.Effect<ProllyRoot, LogicError> {
    return Effect.gen({ self: this }, function* () {
  const dbRev = database.revision;
  if ((this.cached !== undefined) && (this.cached.dbRevision === dbRev)) {
    return this.cached.root;
  }
  const root = yield* snapshotDatabaseToProlly(database, this.blockStore);
  this.cached = { "dbRevision": dbRev, root };
  return root;
});
  }

  getBlocks(database: LogicDatabase, hashes: readonly string[]): Effect.Effect<Readonly<Record<string, ProllyNode>>, LogicError> {
    return Effect.gen({ self: this }, function* () {
  yield* this.rootOf(database);
  const out: Record<string, ProllyNode> = {  };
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

  protected readonly _merkle = new MerkleTracker();

  readonly store: JournalStore;

  protected readonly environment: Record<string, unknown>;

  constructor(store: JournalStore, environment: Record<string, unknown>, database: LogicDatabase, revision: number) {
    this.store = store;
    this.environment = environment;
    this._database = database;
    this._revision = revision;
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
  getProllyBlocks(hashes: readonly string[]): Effect.Effect<Readonly<Record<string, ProllyNode>>, LogicError> {
    return this._merkle.getBlocks(this._database, hashes);
  }

  /** Evaluates a read-only expression against the current database state (queries, `find`, `why`, `proof/*`, `assuming`). Persistent mutations are blocked automatically. */
  read(expression: unknown, options: Pick<RunOptions, "limits" | "onMetrics"> = {  }): Effect.Effect<unknown, EvaluationError> {
    return run(expression, this.environment, { ...(options), "database": this._database, "permissions": { "readOnly": true } });
  }
}

/** A `LogicDatabase` backed by an append-only `JournalStore` with: - whole-transaction atomicity (multi-form `begin` rolls back on failure), - optimistic concurrency (`expectedRevision`), - checkpoint compaction (`compact()`), - time-travel reads (`checkout(revision)`), - persistent copy-on-write branching (`fork()`) and merging (`merge()`). */
export class JournaledDatabase extends JournalView {
  /** Replaces the live database state from a verified Prolly Merkle snapshot (used by Raft `InstallSnapshot` catch-up and crash recovery), persisting a compacted checkpoint into `this.store` so subsequent reopens start from the installed snapshot. */
  installProllySnapshot(root: ProllyRoot, blocks: Readonly<Record<string, ProllyNode>>, revision: number): Effect.Effect<void, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
  for (const [hash, node] of Object.entries(blocks)) {
    yield* this._merkle.blockStore.put(hash, node);
    if (this.store.blockStore !== undefined) {
      yield* this.store.blockStore.put(hash, node);
    }
  }
  const restored = yield* loadDatabaseFromProlly(root, this._merkle.blockStore, this.environment);
  this._database = restored;
  this._revision = Math.max(this._revision, revision);
  this._merkle.invalidate();
  return yield* this.compact();
});
  }

  /** Evaluates `program` as an atomic transaction. - Checks `expectedRevision` before mutating. - If `program` fails mid-way (even in a multi-form `begin`), rolls back to the pre-commit state and appends nothing to the journal. - If the database changed, appends one wire-encoded `JournalEntry` and advances `revision`. */
  commit(program: unknown, options: CommitOptions = {  }): Effect.Effect<CommitResult, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
  const { entry, exit } = yield* this.executeTx(program, options, this._revision, []);
  if (Exit.isFailure(exit)) {
    return yield* Effect.failCause(exit.cause);
  }
  if (entry !== undefined) {
    yield* this.store.append(entry);
    this._revision = entry.revision;
  }
  return exit.value;
});
  }

  private replayWithPending(pendingEntries: readonly JournalEntry[]): Effect.Effect<void, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
  const restored = yield* replayIntoDatabase(this.store, this.environment, this._revision);
  this._database = restored.database;
  return yield* applyJournalEntries(pendingEntries, this.environment, this._database);
});
  }

  private executeTx(program: unknown, opts: CommitOptions, baseRev: number, pendingEntries: readonly JournalEntry[]): Effect.Effect<
    {
      readonly entry?: JournalEntry;
      readonly exit: Exit.Exit<CommitResult, EvaluationError>;
    },
    EvaluationError
  > {
    return Effect.gen({ self: this }, function* () {
  if (hasRevisionConflict(opts.expectedRevision, baseRev)) {
    return { "exit": Exit.fail(new ConflictError({ "actual": baseRev, "expected": opts.expectedRevision as number, "message": `Expected revision ${opts.expectedRevision}, but database is at revision ${baseRev}.` })) };
  }
  const dbRevBefore = this._database.revision;
  const runOptions: Omit<RunOptions, "onMetrics"> = { "database": this._database, ...((opts.limits === undefined ? {  } : { "limits": opts.limits })), ...((opts.permissions === undefined ? {  } : { "permissions": opts.permissions })) };
  const collectedTxData: TxDatom[] = [];
  const collectedTouched = new Set<string>();
  const stopListen = listenDatabase(this._database, ((report) => {
  for (const datom of report.txData) {
    collectedTxData.push(datom);
  }
  for (const rel of report.touched) {
    collectedTouched.add(rel);
  }
}));
  const priorMeta = this._database.pendingTxMeta;
  this._database.pendingTxMeta = opts.meta;
  const outcome = yield* Effect.exit(runWithMetrics(program, this.environment, runOptions));
  this._database.pendingTxMeta = priorMeta;
  stopListen();
  if (Exit.isFailure(outcome)) {
    if (this._database.revision !== dbRevBefore) {
      yield* this.replayWithPending(pendingEntries);
    }
    return { "exit": Exit.failCause(outcome.cause) };
  }
  const { metrics, value } = outcome.value;
  if (this._database.revision === dbRevBefore) {
    return { "exit": Exit.succeed({ "changed": false, "entry": undefined, metrics, "revision": baseRev, "touchedRelations": [], "txData": [], value }) };
  }
  const entry: JournalEntry = { "baseRevision": baseRev, ...((opts.meta === undefined ? {  } : { "meta": opts.meta })), "program": encodeWire(program), "revision": baseRev + 1, "timestampMs": Date.now() };
  return { entry, "exit": Exit.succeed({ "changed": true, entry, metrics, "revision": entry.revision, "touchedRelations": ([...(collectedTouched)]).sort(), "txData": collectedTxData, value }) };
});
  }

  /** Executes a group of transactions sequentially in memory (preserving per-item `expectedRevision` OCC and atomic rollback on individual failure) and flushes all committed entries in one batched WAL write (`appendBatch`). */
  commitBatch(items: readonly {
      readonly options?: CommitOptions;
      readonly program: unknown;
    }[]): Effect.Effect<
    readonly Exit.Exit<CommitResult, EvaluationError>[],
    EvaluationError
  > {
    return Effect.gen({ self: this }, function* () {
  const outcomes: Exit.Exit<CommitResult, EvaluationError>[] = [];
  const pendingEntries: JournalEntry[] = [];
  let nextRev = this._revision;
  for (const item of items) {
    const res = yield* this.executeTx(item.program, (item.options ?? {  }), nextRev, pendingEntries);
    outcomes.push(res.exit);
    if (res.entry !== undefined) {
      pendingEntries.push(res.entry);
      nextRev = res.entry.revision;
    }
  }
  if (pendingEntries.length > 0) {
    if (this.store.appendBatch === undefined) {
      for (const entry of pendingEntries) {
        yield* this.store.append(entry);
      }
    } else {
      yield* this.store.appendBatch(pendingEntries);
    }
    this._revision = nextRev;
  }
  return outcomes;
});
  }

  /** Saves a compacted checkpoint at the current revision. When `store` exposes a content-addressed `blockStore`, writes an incremental structurally shared Prolly checkpoint instead of a monolithic JSON blob. */
  compact(): Effect.Effect<JournalCheckpoint, LogicError> {
    return Effect.gen({ self: this }, function* () {
  const isBound = (name: string) => Object.hasOwn(this.environment, name);
  let checkpoint: JournalCheckpoint;
  if (this.store.blockStore === undefined) {
    const snapshot = yield* saveDatabase(this._database, { isBound });
    checkpoint = { "revision": this._revision, "snapshot": encodeWire(snapshot), "timestampMs": Date.now() };
  } else {
    const prollyRoot = yield* snapshotDatabaseToProlly(this._database, this.store.blockStore, { isBound });
    checkpoint = { prollyRoot, "revision": this._revision, "timestampMs": Date.now() };
  }
  yield* this.store.saveCheckpoint(checkpoint);
  return checkpoint;
});
  }

  /** Reconstructs an isolated `LogicDatabase` at any historical revision. */
  checkout(targetRevision: number): Effect.Effect<LogicDatabase, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
  if ((targetRevision < 0) || (targetRevision > this._revision)) {
    return yield* Effect.fail(new LogicError({ "message": `Revision ${targetRevision} is out of range (current revision is ${this._revision}).` }));
  }
  const { database } = yield* replayIntoDatabase(this.store, this.environment, targetRevision);
  return database;
});
  }

  /** Creates an independent copy-on-write branch rooted at the current revision. Shares parent journal history up to `baseRevision` without serializing or reloading a snapshot, and writes new branch commits into `branchStore`. */
  fork(name = "branch", branchStore: JournalStore = new MemoryJournalStore()): Effect.Effect<Branch, EvaluationError> {
    return Effect.sync((() => {
  const baseRevision = this._revision;
  const forkedDb = cloneDatabase(this._database);
  const cowStore = new ForkedJournalStore(this.store, baseRevision, branchStore);
  return { baseRevision, "journal": new JournaledDatabase(cowStore, this.environment, forkedDb, baseRevision), name };
}));
  }

  /** Merges all commits made on `branch` since its `baseRevision` into this database as a single atomic transaction, checking optimistic concurrency unless `allowFastForwardOnly` is false. */
  merge(branch: Branch, options: Pick<CommitOptions, "limits" | "meta" | "permissions"> & {
      readonly requireBaseRevision?: boolean;
    } = {  }): Effect.Effect<CommitResult, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
  const entries = yield* branch.journal.store.readRange(branch.baseRevision);
  const programs = yield* Effect.forEach(entries, ((entry) => decodeWire(entry.program)));
  let combined: unknown = null;
  if (programs.length === 1) {
    combined = programs[0];
  } else if (programs.length > 1) {
    combined = ["begin", ...(programs)];
  }
  const expectedRevision = options.requireBaseRevision === false ? undefined : branch.baseRevision;
  return yield* this.commit(combined, { ...((expectedRevision === undefined ? {  } : { expectedRevision })), ...((options.limits === undefined ? {  } : { "limits": options.limits })), ...((options.meta === undefined ? {  } : { "meta": options.meta })), ...((options.permissions === undefined ? {  } : { "permissions": options.permissions })) });
});
  }

  /** Subscribes a listener to structured `TxReport` deltas emitted after each committed fact change. Returns an unsubscribe callback. */
  listen(listener: (report: TxReport) => void): () => void {
    return listenDatabase(this._database, listener);
  }

  /** Performs audit-preserving physical excision: permanently scrubs matching facts from the live database, `txLog`, WAL entries, and checkpoints while recording an un-excisable `ExcisionRecord`. */
  excise(predicate: (datom: { readonly relation: string; readonly tuple: Tuple; readonly tx?: number }) => boolean, reason?: string): Effect.Effect<ExcisionRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
  const record = yield* exciseDatabase(this._database, predicate, reason);
  this._revision += 1;
  this._merkle.invalidate();
  const isBound = (name: string) => Object.hasOwn(this.environment, name);
  let checkpoint: JournalCheckpoint;
  if (this.store.blockStore === undefined) {
    {
      const snapshot = yield* saveDatabase(this._database, { isBound });
      checkpoint = { "revision": this._revision, "snapshot": encodeWire(snapshot), "timestampMs": Date.now() };
    }
  } else {
    {
      const prollyRoot = yield* snapshotDatabaseToProlly(this._database, this.store.blockStore, { isBound });
      checkpoint = { prollyRoot, "revision": this._revision, "timestampMs": Date.now() };
    }
  }
  if (this.store.replaceHistory !== undefined) {
    {
      yield* this.store.replaceHistory(checkpoint);
    }
  } else {
    {
      yield* this.store.saveCheckpoint(checkpoint);
    }
  }
  return record;
});
  }
}

/** Single-writer, multi-reader (SWMR) read-only replica backed by any shared `JournalStore` (Datomic / SlateDB pattern). Serves Datalog queries, `find`, `why`, `proof/*`, and `assuming` locally in memory with zero writer contention, and tails only new WAL entries via `sync()` into the incremental `weights.ts` engine. */
export class ReadReplica extends JournalView {
  /** Incrementally pulls newly committed WAL entries past `revision` and applies them to the local `LogicDatabase`. */
  sync(upToRevision?: number): Effect.Effect<ReplicaSyncResult, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
  const fromRevision = this._revision;
  const entries = yield* this.store.readRange(fromRevision, upToRevision);
  const replayed = yield* applyJournalEntries(entries, this.environment, this._database);
  this._revision = replayed ?? fromRevision;
  return { "appliedEntries": entries.length, fromRevision, "toRevision": this._revision };
});
  }
}
