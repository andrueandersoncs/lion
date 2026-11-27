/**
 * SlateDB-inspired object-store `JournalStore` for Lion.
 *
 * Persists WAL entries, compacted checkpoints, and numbered immutable manifests
 * directly to any object store supporting atomic create-if-not-exists CAS
 * (S3, R2, GCS, Tigris, MinIO, local FS, or `MemoryObjectStore`):
 * - Zero external consensus cluster (single-writer fencing via `writerEpoch` CAS).
 * - Snapshot pinning so background compaction & GC never delete objects
 *   referenced by active readers or zero-copy clones.
 * - Zero-copy prefix cloning (`cloneToPrefix`) referencing shared checkpoints.
 */
import { Effect, Result } from "effect";
import { ConflictError, LogicError } from "@/errors/evaluation";
import type {
  JournalCheckpoint,
  JournalEntry,
  JournalStore,
} from "@/logic/journal";
import type { BlockStore, ProllyNode } from "@/logic/prolly";

/** Minimal object storage contract modeled on SlateDB / `object_store`. */
export interface ObjectStore {
  readonly delete: (path: string) => Effect.Effect<void, LogicError>;
  readonly get: (
    path: string
  ) => Effect.Effect<Uint8Array | undefined, LogicError>;
  readonly list: (
    prefix: string
  ) => Effect.Effect<readonly string[], LogicError>;
  readonly put: (
    path: string,
    data: Uint8Array
  ) => Effect.Effect<void, LogicError>;
  /**
   * Atomic create-if-not-exists (`If-None-Match: *`). Fails with
   * `ConflictError` if an object already exists at `path`.
   */
  readonly putIfNotExists: (
    path: string,
    data: Uint8Array
  ) => Effect.Effect<void, ConflictError | LogicError>;
}

/** Pure in-memory `ObjectStore` with atomic `putIfNotExists` CAS. */
export class MemoryObjectStore implements ObjectStore {
  private readonly objects = new Map<string, Uint8Array>();

  get size(): number {
    return this.objects.size;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.sync(() => {
      const value = this.objects.get(path);
      return value === undefined ? undefined : new Uint8Array(value);
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      this.objects.set(path, new Uint8Array(data));
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.suspend(() => {
      if (this.objects.has(path)) {
        return Effect.fail(
          new ConflictError({
            actual: 1,
            expected: 0,
            message: `Object "${path}" already exists (CAS failed).`,
          })
        );
      }
      this.objects.set(path, new Uint8Array(data));
      return Effect.void;
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.sync(() =>
      [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort()
    );
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      this.objects.delete(path);
    });
  }
}

export interface CheckpointPointer {
  readonly path: string;
  readonly revision: number;
  readonly timestampMs: number;
}

export interface SnapshotPin {
  readonly id: string;
  readonly manifestId: number;
  readonly revision: number;
}

/** Immutable point-in-time manifest persisted via numbered CAS objects. */
export interface ObjectStoreManifest {
  readonly checkpoints: readonly CheckpointPointer[];
  readonly lastCompactedRevision: number;
  readonly latestRevision: number;
  readonly manifestId: number;
  readonly pins: readonly SnapshotPin[];
  readonly writerEpoch: number;
}

interface StoredWalRecord {
  readonly entries?: readonly JournalEntry[];
  readonly entry?: JournalEntry;
  readonly writerEpoch: number;
}

export interface CompactionGcResult {
  readonly deletedManifests: number;
  readonly deletedWalObjects: number;
  readonly manifestId: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const padSeq = (n: number): string => String(n).padStart(20, "0");

const encodeJson = (value: unknown): Uint8Array =>
  encoder.encode(JSON.stringify(value));

const decodeJson = <T>(
  bytes: Uint8Array,
  label: string
): Effect.Effect<T, LogicError> =>
  Effect.try({
    catch: (error) =>
      new LogicError({
        message: `Corrupt ${label}: ${error instanceof Error ? error.message : String(error)}.`,
      }),
    try: () => JSON.parse(decoder.decode(bytes)) as T,
  });

const fencedError = (epoch: number) =>
  new LogicError({
    message: `Writer epoch ${epoch} is fenced.`,
  });

const normalizePrefix = (prefix: string): string => {
  if (prefix === "" || prefix.endsWith("/")) {
    return prefix;
  }
  return `${prefix}/`;
};

const parseSeqFromPath = (path: string): number => {
  const slash = path.lastIndexOf("/");
  const file = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = file.indexOf(".");
  const digits = dot >= 0 ? file.slice(0, dot) : file;
  return Number.parseInt(digits, 10);
};

const EMPTY_MANIFEST: ObjectStoreManifest = {
  checkpoints: [],
  lastCompactedRevision: 0,
  latestRevision: 0,
  manifestId: 0,
  pins: [],
  writerEpoch: 0,
};

const collectWalEntries = (
  rec: StoredWalRecord,
  afterRevision: number,
  upToRevision: number | undefined,
  out: JournalEntry[]
): void => {
  const batch = rec.entries ?? (rec.entry === undefined ? [] : [rec.entry]);
  for (const item of batch) {
    if (
      item.revision > afterRevision &&
      (upToRevision === undefined || item.revision <= upToRevision)
    ) {
      out.push(item);
    }
  }
};

/**
 * `JournalStore` backed by an `ObjectStore` using SlateDB's manifest,
 * `writerEpoch` CAS fencing, snapshot pins, and background compaction/GC.
 */
export class ObjectStoreJournalStore implements JournalStore {
  /** Shared content-addressed Prolly block store for incremental checkpoints and zero-copy clones. */
  readonly blockStore: ObjectStoreBlockStore;
  readonly objectStore: ObjectStore;
  readonly prefix: string;
  private _writerEpoch: number;
  private _fenced = false;

  constructor(objectStore: ObjectStore, prefix = "", writerEpoch = 0) {
    this.objectStore = objectStore;
    this.prefix = normalizePrefix(prefix);
    this._writerEpoch = writerEpoch;
    this.blockStore = new ObjectStoreBlockStore(objectStore, "blocks/");
  }

  get writerEpoch(): number {
    return this._writerEpoch;
  }

  get fenced(): boolean {
    return this._fenced;
  }

  private manifestPath(id: number): string {
    return `${this.prefix}manifest/${padSeq(id)}.json`;
  }

  private walPath(revision: number): string {
    return `${this.prefix}wal/${padSeq(revision)}.json`;
  }

  private checkpointPath(revision: number): string {
    return `${this.prefix}checkpoints/${padSeq(revision)}.json`;
  }

  /** Reads the highest-numbered manifest from object storage. */
  readLatestManifest(): Effect.Effect<ObjectStoreManifest, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const files = yield* self.objectStore.list(`${self.prefix}manifest/`);
      const latest = files.at(-1);
      if (latest === undefined) {
        return EMPTY_MANIFEST;
      }
      const bytes = yield* self.objectStore.get(latest);
      if (bytes === undefined) {
        return EMPTY_MANIFEST;
      }
      return yield* decodeJson<ObjectStoreManifest>(
        bytes,
        `manifest ${latest}`
      );
    });
  }

  /** Atomically updates the manifest via numbered CAS retry loop. */
  private updateManifest(
    mutate: (current: ObjectStoreManifest) => ObjectStoreManifest
  ): Effect.Effect<ObjectStoreManifest, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      for (let attempt = 0; attempt < 32; attempt += 1) {
        const current = yield* self.readLatestManifest();
        const next: ObjectStoreManifest = {
          ...mutate(current),
          manifestId: current.manifestId + 1,
        };
        const path = self.manifestPath(next.manifestId);
        const outcome = yield* Effect.result(
          self.objectStore.putIfNotExists(path, encodeJson(next))
        );
        if (Result.isSuccess(outcome)) {
          return next;
        }
        if (outcome.failure._tag !== "ConflictError") {
          return yield* Effect.fail(outcome.failure);
        }
      }
      return yield* Effect.fail(
        new LogicError({
          message: "Manifest CAS update failed after maximum retries.",
        })
      );
    });
  }

  /**
   * Claims write ownership by CAS-incrementing `writerEpoch` in the manifest.
   * Any older writer with a lower epoch is fenced out on its next write.
   */
  claimWriter(): Effect.Effect<number, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const next = yield* self.updateManifest((current) => ({
        ...current,
        writerEpoch: current.writerEpoch + 1,
      }));
      self._writerEpoch = next.writerEpoch;
      self._fenced = false;
      return next.writerEpoch;
    });
  }

  private ensureActiveWriter(): Effect.Effect<void, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      if (self._fenced) {
        return yield* Effect.fail(fencedError(self._writerEpoch));
      }
      const current = yield* self.readLatestManifest();
      if (self._writerEpoch === 0) {
        yield* self.claimWriter();
        return;
      }
      if (current.writerEpoch > self._writerEpoch) {
        self._fenced = true;
        return yield* Effect.fail(fencedError(self._writerEpoch));
      }
    });
  }

  append(entry: JournalEntry): Effect.Effect<void, LogicError> {
    return this.appendBatch([entry]);
  }

  /**
   * Persists a group-committed batch of journal entries in a single atomic
   * object-store PUT (`wal/<lastRev>.json`) and one manifest update.
   */
  appendBatch(
    entries: readonly JournalEntry[]
  ): Effect.Effect<void, LogicError> {
    const self = this;
    const last = entries.at(-1);
    if (last === undefined) {
      return Effect.void;
    }
    return Effect.gen(function* () {
      yield* self.ensureActiveWriter();
      const record: StoredWalRecord =
        entries.length === 1
          ? { entry: last, writerEpoch: self._writerEpoch }
          : { entries, writerEpoch: self._writerEpoch };
      const putResult = yield* Effect.result(
        self.objectStore.putIfNotExists(
          self.walPath(last.revision),
          encodeJson(record)
        )
      );
      if (Result.isFailure(putResult)) {
        if (putResult.failure._tag === "ConflictError") {
          self._fenced = true;
          return yield* Effect.fail(fencedError(self._writerEpoch));
        }
        return yield* Effect.fail(putResult.failure);
      }
      yield* self.updateManifest((current) => ({
        ...current,
        latestRevision: Math.max(current.latestRevision, last.revision),
      }));
    });
  }

  latestCheckpoint(
    atOrBeforeRevision?: number
  ): Effect.Effect<JournalCheckpoint | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const manifest = yield* self.readLatestManifest();
      let best: CheckpointPointer | undefined;
      for (const cp of manifest.checkpoints) {
        if (
          (atOrBeforeRevision === undefined ||
            cp.revision <= atOrBeforeRevision) &&
          (best === undefined || cp.revision > best.revision)
        ) {
          best = cp;
        }
      }
      if (best === undefined) {
        return undefined;
      }
      const bytes = yield* self.objectStore.get(best.path);
      if (bytes === undefined) {
        return yield* Effect.fail(
          new LogicError({
            message: `Missing checkpoint object "${best.path}".`,
          })
        );
      }
      return yield* decodeJson<JournalCheckpoint>(
        bytes,
        `checkpoint ${best.path}`
      );
    });
  }

  readRange(
    afterRevision: number,
    upToRevision?: number
  ): Effect.Effect<readonly JournalEntry[], LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const files = yield* self.objectStore.list(`${self.prefix}wal/`);
      const entries: JournalEntry[] = [];
      for (const path of files) {
        const maxRev = parseSeqFromPath(path);
        if (maxRev <= afterRevision) {
          continue;
        }
        const bytes = yield* self.objectStore.get(path);
        if (bytes === undefined) {
          continue;
        }
        const rec = yield* decodeJson<StoredWalRecord>(bytes, `WAL ${path}`);
        collectWalEntries(rec, afterRevision, upToRevision, entries);
      }
      return entries.sort((a, b) => a.revision - b.revision);
    });
  }

  saveCheckpoint(
    checkpoint: JournalCheckpoint
  ): Effect.Effect<void, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.ensureActiveWriter();
      const path = self.checkpointPath(checkpoint.revision);
      yield* self.objectStore.put(path, encodeJson(checkpoint));
      yield* self.updateManifest((current) => {
        const filtered = current.checkpoints.filter(
          (cp) => cp.revision !== checkpoint.revision
        );
        return {
          ...current,
          checkpoints: [
            ...filtered,
            {
              path,
              revision: checkpoint.revision,
              timestampMs: checkpoint.timestampMs,
            },
          ].sort((a, b) => a.revision - b.revision),
          lastCompactedRevision: Math.max(
            current.lastCompactedRevision,
            checkpoint.revision
          ),
          latestRevision: Math.max(current.latestRevision, checkpoint.revision),
        };
      });
    });
  }

  /**
   * Pins the current manifest/revision for a reader or clone so compaction GC
   * retains all referenced manifests, checkpoints, and WAL objects.
   */
  pinSnapshot(pinId: string): Effect.Effect<SnapshotPin, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      let created: SnapshotPin | undefined;
      yield* self.updateManifest((current) => {
        const pin: SnapshotPin = {
          id: pinId,
          manifestId: current.manifestId,
          revision: current.latestRevision,
        };
        created = pin;
        return {
          ...current,
          pins: [...current.pins.filter((p) => p.id !== pinId), pin],
        };
      });
      return created as SnapshotPin;
    });
  }

  /** Releases a previously created snapshot pin. */
  unpinSnapshot(pinId: string): Effect.Effect<void, LogicError> {
    return Effect.asVoid(
      this.updateManifest((current) => ({
        ...current,
        pins: current.pins.filter((p) => p.id !== pinId),
      }))
    );
  }

  /**
   * Deletes obsolete unpinned manifests and WAL objects strictly older than
   * `lastCompactedRevision` and every active snapshot pin.
   */
  gc(): Effect.Effect<CompactionGcResult, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const manifest = yield* self.readLatestManifest();
      const activeManifestIds = new Set<number>([
        manifest.manifestId,
        ...manifest.pins.map((p) => p.manifestId),
      ]);

      // Retain WAL entries needed by the lowest pinned revision (or latest checkpoint).
      let walCutoff = manifest.lastCompactedRevision;
      for (const pin of manifest.pins) {
        const pinCp = manifest.checkpoints
          .filter((cp) => cp.revision <= pin.revision)
          .at(-1);
        const neededFrom = pinCp?.revision ?? 0;
        if (neededFrom < walCutoff) {
          walCutoff = neededFrom;
        }
      }

      let deletedManifests = 0;
      const manifestFiles = yield* self.objectStore.list(
        `${self.prefix}manifest/`
      );
      for (const path of manifestFiles) {
        const id = parseSeqFromPath(path);
        if (!activeManifestIds.has(id)) {
          yield* self.objectStore.delete(path);
          deletedManifests += 1;
        }
      }

      let deletedWalObjects = 0;
      const walFiles = yield* self.objectStore.list(`${self.prefix}wal/`);
      for (const path of walFiles) {
        const rev = parseSeqFromPath(path);
        if (rev <= walCutoff) {
          yield* self.objectStore.delete(path);
          deletedWalObjects += 1;
        }
      }

      return {
        deletedManifests,
        deletedWalObjects,
        manifestId: manifest.manifestId,
      };
    });
  }

  /**
   * Creates a zero-copy clone at `clonePrefix` referencing the source store's
   * latest checkpoint (and pinning the source so GC retains shared objects).
   */
  cloneToPrefix(
    clonePrefix: string,
    pinId = `clone:${clonePrefix}`
  ): Effect.Effect<ObjectStoreJournalStore, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.pinSnapshot(pinId);
      const sourceManifest = yield* self.readLatestManifest();
      const latestCp = sourceManifest.checkpoints.at(-1);
      const clone = new ObjectStoreJournalStore(self.objectStore, clonePrefix);
      const seedManifest: ObjectStoreManifest = {
        checkpoints: latestCp === undefined ? [] : [latestCp],
        lastCompactedRevision: latestCp?.revision ?? 0,
        latestRevision: latestCp?.revision ?? 0,
        manifestId: 1,
        pins: [],
        writerEpoch: 1,
      };
      yield* self.objectStore
        .putIfNotExists(
          `${clone.prefix}manifest/${padSeq(1)}.json`,
          encodeJson(seedManifest)
        )
        .pipe(
          Effect.mapError((err) =>
            err._tag === "ConflictError"
              ? new LogicError({
                  message: `Clone prefix "${clonePrefix}" already initialized.`,
                })
              : err
          )
        );
      return new ObjectStoreJournalStore(self.objectStore, clonePrefix, 1);
    });
  }
}

/**
 * Opens an `ObjectStoreJournalStore` and claims writer ownership by
 * incrementing `writerEpoch` via CAS.
 */
export const openObjectStoreJournal = (
  objectStore: ObjectStore,
  prefix = ""
): Effect.Effect<ObjectStoreJournalStore, LogicError> =>
  Effect.gen(function* () {
    const store = new ObjectStoreJournalStore(objectStore, prefix);
    yield* store.claimWriter();
    return store;
  });

/**
 * Bridges any `ObjectStore` (S3, R2, FS, SQLite, Durable Object) into a
 * content-addressed `BlockStore` for persistent Prolly trees and LSM spines.
 */
export class ObjectStoreBlockStore implements BlockStore {
  private readonly known = new Set<string>();
  private readonly objectStore: ObjectStore;
  private readonly prefix: string;

  constructor(objectStore: ObjectStore, prefix = "blocks/") {
    this.objectStore = objectStore;
    this.prefix = normalizePrefix(prefix);
  }

  private blockPath(hash: string): string {
    return `${this.prefix}${hash}.json`;
  }

  get(hash: string): Effect.Effect<ProllyNode | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const bytes = yield* self.objectStore.get(self.blockPath(hash));
      if (bytes === undefined) {
        return undefined;
      }
      self.known.add(hash);
      return yield* decodeJson<ProllyNode>(bytes, `Prolly block ${hash}`);
    });
  }

  has(hash: string): Effect.Effect<boolean, LogicError> {
    if (this.known.has(hash)) {
      return Effect.succeed(true);
    }

    return Effect.map(this.objectStore.get(this.blockPath(hash)), (bytes) => {
      if (bytes !== undefined) {
        this.known.add(hash);
        return true;
      }
      return false;
    });
  }

  put(hash: string, node: ProllyNode): Effect.Effect<void, LogicError> {
    if (this.known.has(hash)) {
      return Effect.void;
    }

    return Effect.map(
      this.objectStore.put(this.blockPath(hash), encodeJson(node)),
      () => {
        this.known.add(hash);
      }
    );
  }
}

/**
 * Minimal subset of Cloudflare Durable Objects `DurableObjectStorage` KV API
 * needed to run Lion's `ObjectStore` inside a Cloudflare Worker actor.
 */
export interface DurableObjectStorageLike {
  readonly delete: (key: string) => Promise<boolean> | boolean;
  readonly get: <T = Uint8Array>(
    key: string
  ) => Promise<T | undefined> | T | undefined;
  readonly list: <T = Uint8Array>(options?: {
    readonly prefix?: string;
  }) => Promise<Map<string, T>> | Map<string, T>;
  readonly put: (key: string, value: Uint8Array) => Promise<void> | void;
  readonly transaction: <T>(
    closure: (txn: DurableObjectStorageLike) => Promise<T>
  ) => Promise<T>;
}

/**
 * `ObjectStore` backed by a Cloudflare Durable Object's transactional KV
 * storage (`ctx.storage`), enforcing `putIfNotExists` CAS inside `transaction`.
 */
export class DurableObjectObjectStore implements ObjectStore {
  private readonly storage: DurableObjectStorageLike;
  private readonly prefix: string;

  constructor(storage: DurableObjectStorageLike, prefix = "") {
    this.storage = storage;
    this.prefix = prefix;
  }

  private fullKey(path: string): string {
    return `${this.prefix}${path}`;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error) =>
        new LogicError({
          message: `Object store error: ${error instanceof Error ? error.message : String(error)}.`,
        }),
      try: async () => {
        const value = await this.storage.get<Uint8Array>(this.fullKey(path));
        return value === undefined ? undefined : new Uint8Array(value);
      },
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) =>
        new LogicError({
          message: `Object store error: ${error instanceof Error ? error.message : String(error)}.`,
        }),
      try: async () => {
        await this.storage.put(this.fullKey(path), new Uint8Array(data));
      },
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    const key = this.fullKey(path);
    const self = this;
    return Effect.gen(function* () {
      const inserted = yield* Effect.tryPromise({
        catch: (error) =>
          new LogicError({
            message: `Object store error: ${error instanceof Error ? error.message : String(error)}.`,
          }),
        try: () =>
          self.storage.transaction(async (txn) => {
            const existing = await txn.get<Uint8Array>(key);
            if (existing !== undefined) {
              return false;
            }
            await txn.put(key, new Uint8Array(data));
            return true;
          }),
      });
      if (!inserted) {
        return yield* Effect.fail(
          new ConflictError({
            actual: 1,
            expected: 0,
            message: `Object "${path}" already exists (CAS failed).`,
          })
        );
      }
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    const fullPrefix = this.fullKey(prefix);
    return Effect.tryPromise({
      catch: (error) =>
        new LogicError({
          message: `Object store error: ${error instanceof Error ? error.message : String(error)}.`,
        }),
      try: async () => {
        const entries = await this.storage.list<Uint8Array>({
          prefix: fullPrefix,
        });
        return [...entries.keys()]
          .map((k) => k.slice(this.prefix.length))
          .sort();
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) =>
        new LogicError({
          message: `Object store error: ${error instanceof Error ? error.message : String(error)}.`,
        }),
      try: async () => {
        await this.storage.delete(this.fullKey(path));
      },
    });
  }
}
