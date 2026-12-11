/**
 * Content-addressed in-memory and pluggable object store for Prolly trees, snapshots, and LSM runs.
 */

import { Effect, Result } from "effect";
import { ConflictError, errorMessage, LogicError } from "@/errors/evaluation";
import {
  type JournalCheckpoint,
  type JournalEntry,
  type JournalStore,
  selectLatestCheckpoint,
} from "@/logic/journal";
import {
  type BlockStore,
  collectProllyBlockHashes,
  type ProllyNode,
  type ProllyRoot,
  verifyProllyBlock,
} from "@/logic/prolly";
import { sha256HexBytes, sha256Utf8 } from "@/modules/lib/encoding";

export interface BlockCodec {
  readonly decode: (
    bytes: Uint8Array,
    label: string
  ) => Effect.Effect<ProllyNode, LogicError>;
  readonly encode: (node: ProllyNode) => Effect.Effect<Uint8Array, LogicError>;
}

const jsonBlockCodec: BlockCodec = {
  decode: (bytes, label) =>
    Effect.try({
      catch: (error) =>
        new LogicError({
          message: `Cannot decode ${label}: ${errorMessage(error)}.`,
        }),
      try: () => JSON.parse(decoder.decode(bytes)) as ProllyNode,
    }),
  encode: (node) => Effect.sync(() => encoder.encode(JSON.stringify(node))),
};

export interface ObjectStore {
  readonly delete: (path: string) => Effect.Effect<void, LogicError>;
  readonly get: (
    path: string
  ) => Effect.Effect<Uint8Array | undefined, LogicError>;
  /**
   * Optional byte-range read `[start, end)`.
   * When `start < 0` and `end === undefined`, reads the trailing `-start` bytes (suffix/footer read).
   */
  readonly getRange?: (
    path: string,
    start: number,
    end?: number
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
  /** Optional object metadata used for orphan GC grace windows. */
  readonly stat?: (
    path: string
  ) => Effect.Effect<
    { readonly modifiedAtMs: number; readonly size: number } | undefined,
    LogicError
  >;
}

export interface ConditionalWriteProbeResult {
  readonly mode: "multi_writer" | "single_writer";
  readonly supported: boolean;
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

export interface ObjectStoreManifest {
  readonly checkpoints: readonly CheckpointPointer[];
  readonly lastCompactedRevision: number;
  readonly latestRevision: number;
  readonly manifestId: number;
  readonly pins: readonly SnapshotPin[];
  readonly retired?: readonly RetiredObject[];
  readonly writerEpoch: number;
}

interface StoredWalRecord {
  readonly entries?: readonly JournalEntry[];
  readonly entry?: JournalEntry;
  readonly writeId?: string;
  readonly writerEpoch: number;
}

export interface CompactionGcResult {
  readonly deletedBlocks: number;
  readonly deletedCheckpoints: number;
  readonly deletedManifests: number;
  readonly deletedWalObjects: number;
  readonly dryRun?: boolean;
  readonly manifestId: number;
  readonly skippedGrace?: number;
}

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

export interface RetiredObject {
  readonly path: string;
  readonly retiredAtMs: number;
  readonly retiredInManifest: number;
}

export interface CommitFileEntry {
  readonly name: string;
  readonly sha256: string;
  readonly size: number;
}

export interface CommitMarker {
  readonly files: readonly CommitFileEntry[];
  readonly format: 1;
}

export interface GcOptions {
  readonly dryRun?: boolean;
  readonly graceMs?: number;
  readonly nowMs?: number;
  readonly orphanGraceMs?: number;
  readonly sweepBlocks?: boolean;
}

export interface ObjectStoreBlockStoreOptions {
  /** Block serialization codec (defaults to UTF-8 JSON block codec). */
  readonly codec?: BlockCodec;
}

interface FailpointEntry {
  hits: number;
  readonly message: string;
  readonly triggerAt: number;
}

export const COMMIT_MARKER_NAME = "_COMMIT";

export const DEFAULT_GC_GRACE_MS = 3_600_000;

export const DEFAULT_GC_ORPHAN_GRACE_MS = 86_400_000;

const failpoints = new Map<string, FailpointEntry>();

function objectStoreMsg(subject: string, detail: string): string {
  return `Object store error (${subject}): ${detail}.`;
}

const copyBytes = (bytes: Uint8Array | undefined): Uint8Array | undefined =>
  bytes === undefined ? undefined : new Uint8Array(bytes);

const casConflict = (path: string): ConflictError =>
  new ConflictError({
    actual: 1,
    expected: 0,
    message: objectStoreMsg("CAS", `${path} exists`),
  });

const padSeq = (n: number): string => String(n).padStart(20, "0");

export const encodeJson = (value: unknown): Uint8Array =>
  encoder.encode(JSON.stringify(value));

export const decodeJson = <T>(
  bytes: Uint8Array,
  label: string,
  formatError?: (detail: string) => LogicError
): Effect.Effect<T, LogicError> =>
  Effect.try({
    catch: (error) => {
      const detail = errorMessage(error);
      return formatError === undefined
        ? new LogicError({ message: `Corrupt ${label}: ${detail}.` })
        : formatError(detail);
    },
    try: () => JSON.parse(decoder.decode(bytes)) as T,
  });

export const readJsonObject = <T>(
  store: ObjectStore,
  path: string,
  label: string,
  formatError?: (detail: string) => LogicError
): Effect.Effect<T | undefined, LogicError> =>
  Effect.flatMap(store.get(path), (bytes) =>
    bytes === undefined
      ? Effect.succeed(undefined)
      : decodeJson<T>(bytes, label, formatError)
  );

export const writeJsonObject = (
  store: ObjectStore,
  path: string,
  value: unknown
): Effect.Effect<void, LogicError> => store.put(path, encodeJson(value));

const fencedError = (epoch: number) =>
  new LogicError({
    message: objectStoreMsg("writer", `epoch ${epoch} fenced`),
  });

/** Returns true when an error represents a transient object-store writer-epoch fence, ConflictError, or manifest CAS contention. */
export const isObjectStoreFenceError = (err: unknown): boolean => {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    err instanceof ConflictError ||
    msg.includes("ConflictError") ||
    (msg.includes("epoch ") && msg.includes("fenced")) ||
    (msg.includes("CAS update failed") &&
      (msg.includes("manifest") || msg.includes("Manifest")))
  );
};

const normalizePrefix = (prefix: string): string =>
  prefix === "" || prefix.endsWith("/") ? prefix : `${prefix}/`;

const parseSeqFromPath = (path: string): number => {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const dot = file.indexOf(".");
  return Number.parseInt(dot >= 0 ? file.slice(0, dot) : file, 10);
};

const collectWalEntries = (
  rec: StoredWalRecord,
  afterRevision: number,
  upToRevision: number | undefined,
  out: JournalEntry[]
): void => {
  for (const item of rec.entries ?? (rec.entry ? [rec.entry] : [])) {
    if (
      item.revision > afterRevision &&
      (upToRevision === undefined || item.revision <= upToRevision)
    ) {
      out.push(item);
    }
  }
};

const retainedCheckpointsFor = (manifest: ObjectStoreManifest): Set<string> => {
  const retained = new Set<string>();
  const latest = manifest.checkpoints.at(-1);
  if (latest !== undefined) {
    retained.add(latest.path);
  }
  for (const pin of manifest.pins) {
    const pinCp = selectLatestCheckpoint(manifest.checkpoints, pin.revision);
    if (pinCp !== undefined) {
      retained.add(pinCp.path);
    }
  }
  return retained;
};

const hasDirSegment = (path: string, dir: string): boolean =>
  (path.startsWith(`${dir}/`) || path.includes(`/${dir}/`)) &&
  path.endsWith(".json");

const markRootsFromPaths = <T>(
  objectStore: ObjectStore,
  blockStore: ObjectStoreBlockStore,
  paths: Iterable<string>,
  labelPrefix: string,
  rootsOf: (doc: T) => readonly ProllyRoot[],
  liveHashes: Set<string>
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    for (const path of paths) {
      const doc = yield* readJsonObject<T>(
        objectStore,
        path,
        `${labelPrefix} ${path}`
      );
      if (doc === undefined) {
        continue;
      }
      for (const root of rootsOf(doc)) {
        yield* collectProllyBlockHashes(root, blockStore, liveHashes);
      }
    }
  });

/** Global mark-and-sweep garbage collector for shared content-addressed `blocks/<hash>.json` Prolly chunks across all prefixes (clones, tenants, checkpoints, and persisted spines) in `objectStore`. */
export const sweepUnreferencedBlocks = (
  objectStore: ObjectStore,
  options: {
    readonly dryRun?: boolean;
    readonly nowMs?: number;
    readonly orphanGraceMs?: number;
  } = {}
): Effect.Effect<number, LogicError> =>
  Effect.gen(function* () {
    const allKeys = yield* objectStore.list("");
    const blockPaths = allKeys.filter(
      (k) => k.startsWith("blocks/") && k.endsWith(".json")
    );
    if (blockPaths.length === 0) {
      return 0;
    }
    const referencedCheckpoints = new Set<string>();
    for (const path of allKeys) {
      if (!hasDirSegment(path, "manifest")) {
        continue;
      }
      const manifest = yield* readJsonObject<ObjectStoreManifest>(
        objectStore,
        path,
        `manifest ${path}`
      );
      for (const cp of manifest?.checkpoints ?? []) {
        referencedCheckpoints.add(cp.path);
      }
      for (const ret of manifest?.retired ?? []) {
        referencedCheckpoints.add(ret.path);
      }
    }
    const blockStore = new ObjectStoreBlockStore(objectStore, "blocks/");
    const liveHashes = new Set<string>();
    yield* markRootsFromPaths<JournalCheckpoint>(
      objectStore,
      blockStore,
      referencedCheckpoints,
      "checkpoint",
      (cp) => (cp.prollyRoot === undefined ? [] : [cp.prollyRoot]),
      liveHashes
    );
    const orphanGraceMs = options.orphanGraceMs ?? 0;
    const nowMs = options.nowMs ?? Date.now();
    const dryRun = options.dryRun === true;
    let deletedBlocks = 0;
    for (const path of blockPaths) {
      const hash = path.slice("blocks/".length, 0 - ".json".length);
      if (liveHashes.has(hash)) {
        continue;
      }
      if (yield* isWithinOrphanGrace(objectStore, path, orphanGraceMs, nowMs)) {
        continue;
      }
      if (!dryRun) {
        yield* objectStore.delete(path);
      }
      deletedBlocks += 1;
    }
    return deletedBlocks;
  });

const computeWalCutoff = (manifest: ObjectStoreManifest): number => {
  let walCutoff = manifest.lastCompactedRevision;
  for (const pin of manifest.pins) {
    const neededFrom =
      selectLatestCheckpoint(manifest.checkpoints, pin.revision)?.revision ?? 0;
    if (neededFrom < walCutoff) {
      walCutoff = neededFrom;
    }
  }
  return walCutoff;
};

const deleteMatchingFiles = (
  store: ObjectStore,
  prefix: string,
  shouldDelete: (seq: number) => boolean,
  dryRun = false,
  graceMs = 0,
  nowMs: number = Date.now()
): Effect.Effect<
  { readonly deleted: number; readonly skippedGrace: number },
  LogicError
> =>
  Effect.gen(function* () {
    let deleted = 0;
    let skippedGrace = 0;
    const files = yield* store.list(prefix);
    for (const path of files) {
      if (shouldDelete(parseSeqFromPath(path))) {
        if (graceMs > 0 && store.stat !== undefined) {
          const meta = yield* store.stat(path);
          if (meta !== undefined && nowMs - meta.modifiedAtMs < graceMs) {
            skippedGrace += 1;
            continue;
          }
        }
        if (!dryRun) {
          yield* store.delete(path);
        }
        deleted += 1;
      }
    }
    return { deleted, skippedGrace };
  });

/** Opens an `ObjectStoreJournalStore` and claims writer ownership by incrementing `writerEpoch` via CAS. */
export const openObjectStoreJournal = (
  objectStore: ObjectStore,
  prefix = ""
): Effect.Effect<ObjectStoreJournalStore, LogicError> => {
  const store = new ObjectStoreJournalStore(objectStore, prefix);
  return Effect.as(store.claimWriter(), store);
};

/** `ObjectStore` backed by a Cloudflare Durable Object's transactional KV storage (`ctx.storage`), enforcing `putIfNotExists` CAS inside `transaction`. */
const tryStore = <A>(fn: () => Promise<A>): Effect.Effect<A, LogicError> =>
  Effect.tryPromise({
    catch: (error) =>
      new LogicError({ message: objectStoreMsg("io", errorMessage(error)) }),
    try: fn,
  });

/** Arms a named durability failpoint to fail with `LogicError` on its `triggerAt`-th hit (for crash-point durability tests). */
export const armFailpoint = (
  name: string,
  triggerAt = 1,
  message: string | undefined = undefined
): void => {
  failpoints.set(name, {
    hits: 0,
    message: message ?? `Failpoint triggered: ${name}`,
    triggerAt,
  });
};

/** Disarms all active durability failpoints. */
export const clearFailpoints = (): void => {
  failpoints.clear();
};

/** Returns how many times an armed durability failpoint has been reached. */
export const failpointHits = (name: string): number => {
  return failpoints.get(name)?.hits ?? 0;
};

const checkFailpoint = (name: string): Effect.Effect<void, LogicError> => {
  if (failpoints.size === 0) {
    return Effect.void;
  }
  const fp = failpoints.get(name);
  if (fp === undefined) {
    return Effect.void;
  }
  fp.hits += 1;
  if (fp.hits === fp.triggerAt) {
    return Effect.fail(new LogicError({ message: fp.message }));
  }
  return Effect.void;
};

/** Writes a two-phase `_COMMIT` marker recording file sizes and SHA-256 digests after all data objects under `prefix` have been uploaded. */
export const writeCommitMarker = (
  store: ObjectStore,
  prefix: string,
  fileNames: readonly string[]
): Effect.Effect<CommitMarker, LogicError> => {
  const norm = normalizePrefix(prefix);
  return Effect.gen(function* () {
    const files = [] as CommitFileEntry[];
    for (const name of fileNames) {
      const bytes = yield* store.get(`${norm}${name}`);
      if (bytes === undefined) {
        return yield* Effect.fail(
          new LogicError({
            message: objectStoreMsg("commit", `missing ${norm}${name}`),
          })
        );
      }
      const digest = sha256HexBytes(bytes);
      files.push({ name, sha256: digest, size: bytes.byteLength });
    }
    const marker = { files, format: 1 as const } as CommitMarker;
    yield* writeJsonObject(store, `${norm}${COMMIT_MARKER_NAME}`, marker);
    return marker;
  });
};

/** Verifies that `${prefix}_COMMIT` exists and every listed file matches its recorded byte size and SHA-256 digest. */
export const verifyCommitMarker = (
  store: ObjectStore,
  prefix: string
): Effect.Effect<boolean, LogicError> => {
  const norm = normalizePrefix(prefix);
  return Effect.gen(function* () {
    const marker = yield* readJsonObject<CommitMarker>(
      store,
      `${norm}${COMMIT_MARKER_NAME}`,
      "commit marker"
    );
    if (marker === undefined || marker.format !== 1) {
      return false;
    }
    for (const f of marker.files) {
      const bytes = yield* store.get(`${norm}${f.name}`);
      if (bytes === undefined || bytes.byteLength !== f.size) {
        return false;
      }
      const digest = sha256HexBytes(bytes);
      if (digest !== f.sha256) {
        return false;
      }
    }
    return true;
  });
};

const isWithinOrphanGrace = (
  store: ObjectStore,
  path: string,
  orphanGraceMs: number,
  nowMs: number
): Effect.Effect<boolean, LogicError> => {
  if (orphanGraceMs <= 0 || store.stat === undefined) {
    return Effect.succeed(false);
  }
  return Effect.map(
    store.stat(path),
    (info) => info !== undefined && nowMs - info.modifiedAtMs < orphanGraceMs
  );
};

/** Slices `[start, end)` from `data` (or the trailing `-start` bytes when `start < 0` and `end === undefined`). */
export const sliceByteRange = (
  data: Uint8Array,
  start: number,
  end?: number
): Effect.Effect<Uint8Array, LogicError> => {
  if (
    !Number.isFinite(start) ||
    (end !== undefined && !Number.isFinite(end)) ||
    (start < 0 && end !== undefined) ||
    (end !== undefined && end < start)
  ) {
    const detail = `range[${start},${end ?? "EOF"})`;
    return Effect.fail(
      new LogicError({ message: objectStoreMsg("io", detail) })
    );
  }
  if (start < 0) {
    const from = Math.max(0, data.byteLength + Math.trunc(start));
    return Effect.succeed(data.slice(from));
  }
  const lo = Math.max(0, Math.min(data.byteLength, Math.floor(start)));
  const hi =
    end === undefined
      ? data.byteLength
      : Math.max(lo, Math.min(data.byteLength, Math.floor(end)));
  return Effect.succeed(data.slice(lo, hi));
};

/** Reads byte range `[start, end)` (or trailing `-start` bytes when `start < 0` and `end === undefined`) from `store`, using `store.getRange` when available and falling back to `store.get` + `sliceByteRange`. */
export const readObjectRange = (
  store: ObjectStore,
  path: string,
  start: number,
  end?: number
): Effect.Effect<Uint8Array | undefined, LogicError> => {
  if (store.getRange !== undefined) {
    return store.getRange(path, start, end);
  }
  return Effect.flatMap(store.get(path), (bytes) =>
    bytes === undefined
      ? Effect.succeed(undefined)
      : sliceByteRange(bytes, start, end)
  );
};

/** Verifies at writable startup whether `store` enforces `putIfNotExists` (`If-None-Match: *`) by creating a unique scratch key twice and deleting it afterward. */
export const probeObjectStoreConditionalWrites = (
  store: ObjectStore,
  prefix = ""
): Effect.Effect<ConditionalWriteProbeResult, LogicError> => {
  const probePath = `${normalizePrefix(prefix)}_lion_cas_probe/${globalThis.crypto.randomUUID()}.json`;
  const payload = encodeJson({ probe: true });
  const runProbe = Effect.gen(function* () {
    const first = yield* Effect.result(
      store.putIfNotExists(probePath, payload)
    );
    if (Result.isFailure(first)) {
      return yield* Effect.fail(
        new LogicError({
          message: objectStoreMsg("io", errorMessage(first.failure)),
        })
      );
    }
    const second = yield* Effect.result(
      store.putIfNotExists(probePath, payload)
    );
    if (Result.isFailure(second)) {
      if (second.failure._tag === "ConflictError") {
        return {
          mode: "multi_writer",
          supported: true,
        } as ConditionalWriteProbeResult;
      }
      return yield* Effect.fail(second.failure);
    }
    return {
      mode: "single_writer",
      supported: false,
    } as ConditionalWriteProbeResult;
  });
  return Effect.ensuring(runProbe, Effect.ignore(store.delete(probePath)));
};

/** Pure in-memory `ObjectStore` with atomic `putIfNotExists` CAS. */
export class MemoryObjectStore implements ObjectStore {
  private readonly objects = new Map<string, Uint8Array>();

  private readonly modifiedAt = new Map<string, number>();

  get size(): number {
    return this.objects.size;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.sync(() => copyBytes(this.objects.get(path)));
  }

  getRange(
    path: string,
    start: number,
    end?: number
  ): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.suspend(() => {
      const bytes = this.objects.get(path);
      if (bytes === undefined) {
        return Effect.succeed(undefined);
      }
      return sliceByteRange(bytes, start, end);
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      this.objects.set(path, new Uint8Array(data));
      this.modifiedAt.set(path, Date.now());
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.suspend(() => {
      if (this.objects.has(path)) {
        return Effect.fail(casConflict(path));
      }
      this.objects.set(path, new Uint8Array(data));
      this.modifiedAt.set(path, Date.now());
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
      this.modifiedAt.delete(path);
    });
  }

  stat(
    path: string
  ): Effect.Effect<
    { readonly modifiedAtMs: number; readonly size: number } | undefined,
    LogicError
  > {
    return Effect.sync(() => {
      const bytes = this.objects.get(path);
      if (bytes === undefined) {
        return undefined;
      }
      return {
        modifiedAtMs: this.modifiedAt.get(path) ?? 0,
        size: bytes.byteLength,
      };
    });
  }
}

/** `JournalStore` backed by an `ObjectStore` using SlateDB's manifest, `writerEpoch` CAS fencing, snapshot pins, and background compaction/GC. */
export class ObjectStoreJournalStore implements JournalStore {
  /** Shared content-addressed Prolly block store for incremental checkpoints and zero-copy clones. */
  readonly blockStore: ObjectStoreBlockStore;

  readonly objectStore: ObjectStore;

  readonly prefix: string;

  private _writerEpoch: number;

  private _fenced = false;

  private readonly writerInstanceId: string;

  constructor(objectStore: ObjectStore, prefix = "", writerEpoch = 0) {
    this.objectStore = objectStore;
    this.prefix = normalizePrefix(prefix);
    this._writerEpoch = writerEpoch;
    this.writerInstanceId = globalThis.crypto.randomUUID();
    this.blockStore = new ObjectStoreBlockStore(objectStore, "blocks/");
  }

  get writerEpoch(): number {
    return this._writerEpoch;
  }

  get fenced(): boolean {
    return this._fenced;
  }

  private seqPath(dir: string, seq: number): string {
    return `${this.prefix}${dir}/${padSeq(seq)}.json`;
  }

  /** Reads the highest-numbered manifest from object storage. */
  readLatestManifest(): Effect.Effect<ObjectStoreManifest, LogicError> {
    return Effect.flatMap(
      this.objectStore.list(`${this.prefix}manifest/`),
      (files) => {
        const latest = files.at(-1);
        return latest === undefined
          ? Effect.succeed(EMPTY_MANIFEST)
          : Effect.map(
              readJsonObject<ObjectStoreManifest>(
                this.objectStore,
                latest,
                `manifest ${latest}`
              ),
              (m) => m ?? EMPTY_MANIFEST
            );
      }
    );
  }

  private updateManifest(
    mutate: (current: ObjectStoreManifest) => ObjectStoreManifest,
    enforceEpoch = false
  ): Effect.Effect<ObjectStoreManifest, LogicError> {
    return Effect.gen({ self: this }, function* () {
      for (let attempt = 0; attempt < 32; attempt += 1) {
        const current = yield* this.readLatestManifest();
        if (enforceEpoch && current.writerEpoch > this._writerEpoch) {
          this._fenced = true;
          return yield* Effect.fail(fencedError(this._writerEpoch));
        }
        const next: ObjectStoreManifest = {
          ...mutate(current),
          manifestId: current.manifestId + 1,
        };
        const outcome = yield* Effect.result(
          this.objectStore.putIfNotExists(
            this.seqPath("manifest", next.manifestId),
            encodeJson(next)
          )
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
          message: objectStoreMsg("manifest", "CAS max retries"),
        })
      );
    });
  }

  /** Claims write ownership by CAS-incrementing `writerEpoch` in the manifest. Any older writer with a lower epoch is fenced out on its next write. */
  claimWriter(): Effect.Effect<number, LogicError> {
    return Effect.map(
      this.updateManifest((current) => ({
        ...current,
        writerEpoch: current.writerEpoch + 1,
      })),
      (next) => {
        this._writerEpoch = next.writerEpoch;
        this._fenced = false;
        return next.writerEpoch;
      }
    );
  }

  private ensureActiveWriter(): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (this._fenced) {
        return yield* Effect.fail(fencedError(this._writerEpoch));
      }
      const current = yield* this.readLatestManifest();
      if (this._writerEpoch === 0) {
        yield* this.claimWriter();
        return;
      }
      if (current.writerEpoch > this._writerEpoch) {
        this._fenced = true;
        return yield* Effect.fail(fencedError(this._writerEpoch));
      }
    });
  }

  append(entry: JournalEntry): Effect.Effect<void, LogicError> {
    return this.appendBatch([entry]);
  }

  /** Persists a group-committed batch of journal entries in a single atomic object-store PUT (`wal/<lastRev>.json`) and one manifest update. */
  appendBatch(
    entries: readonly JournalEntry[]
  ): Effect.Effect<void, LogicError> {
    const last = entries.at(-1);
    if (last === undefined) {
      return Effect.void;
    }
    return Effect.gen({ self: this }, function* () {
      yield* this.ensureActiveWriter();
      yield* checkFailpoint("wal.put.before");
      const writeId = sha256Utf8(
        JSON.stringify({
          entries: entries.map((entry) => ({
            baseRevision: entry.baseRevision,
            idempotencyKey: entry.idempotencyKey,
            meta: entry.meta,
            program: entry.program,
            result: entry.result,
            revision: entry.revision,
          })),
          writerEpoch: this._writerEpoch,
          writerInstanceId: this.writerInstanceId,
        })
      );
      const record = (
        entries.length === 1
          ? { entry: last, writeId, writerEpoch: this._writerEpoch }
          : { entries, writeId, writerEpoch: this._writerEpoch }
      ) as StoredWalRecord;
      const walPath = this.seqPath("wal", last.revision);
      const putResult = yield* Effect.result(
        this.objectStore.putIfNotExists(walPath, encodeJson(record))
      );
      if (Result.isFailure(putResult)) {
        if (putResult.failure._tag === "ConflictError") {
          const existing = yield* readJsonObject<StoredWalRecord>(
            this.objectStore,
            walPath,
            `WAL ${walPath}`
          );
          const ownRetry =
            existing !== undefined &&
            existing.writerEpoch === this._writerEpoch &&
            existing.writeId === writeId;
          if (!ownRetry) {
            this._fenced = true;
            return yield* Effect.fail(fencedError(this._writerEpoch));
          }
        } else {
          return yield* Effect.fail(putResult.failure);
        }
      }
      yield* checkFailpoint("wal.put.after_before_manifest");
      const bump = (c: ObjectStoreManifest): ObjectStoreManifest => ({
        ...c,
        latestRevision: Math.max(c.latestRevision, last.revision),
      });
      return yield* this.updateManifest(bump, true);
    });
  }

  latestCheckpoint(
    atOrBeforeRevision?: number
  ): Effect.Effect<JournalCheckpoint | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const manifest = yield* this.readLatestManifest();
      const best = selectLatestCheckpoint(
        manifest.checkpoints,
        atOrBeforeRevision
      );
      if (best === undefined) {
        return undefined;
      }
      const cp = yield* readJsonObject<JournalCheckpoint>(
        this.objectStore,
        best.path,
        `checkpoint ${best.path}`
      );
      if (cp === undefined) {
        return yield* Effect.fail(
          new LogicError({
            message: objectStoreMsg("checkpoint", `missing ${best.path}`),
          })
        );
      }
      return cp;
    });
  }

  readRange(
    afterRevision: number,
    upToRevision?: number
  ): Effect.Effect<readonly JournalEntry[], LogicError> {
    return Effect.gen({ self: this }, function* () {
      const files = yield* this.objectStore.list(`${this.prefix}wal/`);
      const entries: JournalEntry[] = [];
      for (const path of files) {
        if (parseSeqFromPath(path) <= afterRevision) {
          continue;
        }
        const rec = yield* readJsonObject<StoredWalRecord>(
          this.objectStore,
          path,
          `WAL ${path}`
        );
        if (rec !== undefined) {
          collectWalEntries(rec, afterRevision, upToRevision, entries);
        }
      }
      return entries.sort((a, b) => a.revision - b.revision);
    });
  }

  saveCheckpoint(
    checkpoint: JournalCheckpoint
  ): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.ensureActiveWriter();
      yield* checkFailpoint("checkpoint.put.before");
      const path = this.seqPath("checkpoints", checkpoint.revision);
      yield* this.objectStore.put(path, encodeJson(checkpoint));
      yield* checkFailpoint("checkpoint.put.after_before_manifest");
      return yield* this.updateManifest((current) => {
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
      }, true);
    });
  }

  /** Pins the current manifest/revision for a reader or clone so compaction GC retains all referenced manifests, checkpoints, and WAL objects. */
  pinSnapshot(pinId: string): Effect.Effect<SnapshotPin, LogicError> {
    let created: SnapshotPin | undefined;
    return Effect.map(
      this.updateManifest((current) => {
        created = {
          id: pinId,
          manifestId: current.manifestId,
          revision: current.latestRevision,
        };
        return {
          ...current,
          pins: [...current.pins.filter((p) => p.id !== pinId), created],
        };
      }),
      () => created as SnapshotPin
    );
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

  private retireAndReapCheckpoints(
    manifest: ObjectStoreManifest,
    graceMs: number,
    nowMs: number,
    dryRun: boolean
  ): Effect.Effect<
    {
      readonly deletedCheckpoints: number;
      readonly manifest: ObjectStoreManifest;
      readonly skippedGrace: number;
    },
    LogicError
  > {
    return Effect.gen({ self: this }, function* () {
      const retained = retainedCheckpointsFor(manifest);
      const obsolete = manifest.checkpoints.filter(
        (cp) => !retained.has(cp.path)
      );
      const existingRetired = manifest.retired ?? [];
      const newlyRetired = obsolete.map((cp) => ({
        path: cp.path,
        retiredAtMs: nowMs,
        retiredInManifest: manifest.manifestId,
      }));
      const allRetired = [...existingRetired, ...newlyRetired];
      const due = allRetired.filter((r) => nowMs - r.retiredAtMs >= graceMs);
      const keptRetired = allRetired.filter(
        (r) => nowMs - r.retiredAtMs < graceMs
      );
      let nextManifest = manifest;
      if (
        !dryRun &&
        manifest.manifestId > 0 &&
        (obsolete.length > 0 || due.length > 0)
      ) {
        nextManifest = yield* this.updateManifest((current) => ({
          ...current,
          checkpoints: current.checkpoints.filter((cp) =>
            retained.has(cp.path)
          ),
          retired: keptRetired,
        }));
      }
      let deletedCheckpoints = 0;
      for (const r of due) {
        if (r.path.startsWith(`${this.prefix}checkpoints/`)) {
          if (!dryRun) {
            yield* this.objectStore.delete(r.path);
          }
          deletedCheckpoints += 1;
        }
      }
      return {
        deletedCheckpoints,
        manifest: nextManifest,
        skippedGrace: keptRetired.length,
      };
    });
  }

  /** Deletes obsolete unpinned manifests, WAL objects, obsolete checkpoints, and (by default) sweeps unreachable content-addressed Prolly chunks in `blocks/` after marking every live checkpoint and persisted spine across the store. */
  gc(options: GcOptions = {}): Effect.Effect<CompactionGcResult, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const graceMs = options.graceMs ?? 0;
      const orphanGraceMs = options.orphanGraceMs ?? graceMs;
      const nowMs = options.nowMs ?? Date.now();
      const dryRun = options.dryRun === true;
      const initial = yield* this.readLatestManifest();
      yield* checkFailpoint("gc.before_delete");
      const reaped = yield* this.retireAndReapCheckpoints(
        initial,
        graceMs,
        nowMs,
        dryRun
      );
      const manifest = reaped.manifest;
      const rechecked = yield* this.readLatestManifest();
      if (!dryRun && rechecked.manifestId !== manifest.manifestId) {
        return {
          deletedBlocks: 0,
          deletedCheckpoints: reaped.deletedCheckpoints,
          deletedManifests: 0,
          deletedWalObjects: 0,
          dryRun,
          manifestId: rechecked.manifestId,
          skippedGrace: reaped.skippedGrace,
        };
      }
      const activeManifestIds = new Set<number>([
        manifest.manifestId,
        ...manifest.pins.map((p) => p.manifestId),
      ]);
      const walCutoff = computeWalCutoff(manifest);
      const manifestSweep = yield* deleteMatchingFiles(
        this.objectStore,
        `${this.prefix}manifest/`,
        (id) => !activeManifestIds.has(id),
        dryRun,
        graceMs,
        nowMs
      );
      const walSweep = yield* deleteMatchingFiles(
        this.objectStore,
        `${this.prefix}wal/`,
        (rev) => rev <= walCutoff,
        dryRun,
        graceMs,
        nowMs
      );
      const deletedBlocks =
        options.sweepBlocks === false
          ? 0
          : yield* sweepUnreferencedBlocks(this.objectStore, {
              dryRun,
              nowMs,
              orphanGraceMs,
            });
      if (!dryRun && deletedBlocks > 0) {
        this.blockStore.clearKnown();
      }
      return {
        deletedBlocks,
        deletedCheckpoints: reaped.deletedCheckpoints,
        deletedManifests: manifestSweep.deleted,
        deletedWalObjects: walSweep.deleted,
        dryRun,
        manifestId: manifest.manifestId,
        skippedGrace:
          reaped.skippedGrace +
          manifestSweep.skippedGrace +
          walSweep.skippedGrace,
      };
    });
  }

  /** Creates a zero-copy clone at `clonePrefix` referencing the source store's latest checkpoint (and pinning the source so GC retains shared objects). */
  cloneToPrefix(
    clonePrefix: string,
    pinId = `clone:${clonePrefix}`
  ): Effect.Effect<ObjectStoreJournalStore, LogicError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.pinSnapshot(pinId);
      const sourceManifest = yield* this.readLatestManifest();
      const latestCp = sourceManifest.checkpoints.at(-1);
      const clone = new ObjectStoreJournalStore(
        this.objectStore,
        clonePrefix,
        1
      );
      const seedManifest: ObjectStoreManifest = {
        checkpoints: latestCp === undefined ? [] : [latestCp],
        lastCompactedRevision: latestCp?.revision ?? 0,
        latestRevision: latestCp?.revision ?? 0,
        manifestId: 1,
        pins: [],
        writerEpoch: 1,
      };
      yield* this.objectStore
        .putIfNotExists(clone.seqPath("manifest", 1), encodeJson(seedManifest))
        .pipe(
          Effect.mapError((err) =>
            err._tag === "ConflictError"
              ? new LogicError({
                  message: objectStoreMsg(
                    "clone",
                    `${clonePrefix} initialized`
                  ),
                })
              : err
          )
        );
      return clone;
    });
  }
}

/** Bridges any `ObjectStore` (S3, R2, FS, SQLite, Durable Object) into a content-addressed `BlockStore` for persistent Prolly trees and LSM spines. */
export class ObjectStoreBlockStore implements BlockStore {
  private readonly known = new Set<string>();

  private readonly objectStore: ObjectStore;

  private readonly prefix: string;

  private readonly codec: BlockCodec;

  constructor(
    objectStore: ObjectStore,
    prefix = "blocks/",
    options: ObjectStoreBlockStoreOptions = {}
  ) {
    this.objectStore = objectStore;
    this.prefix = normalizePrefix(prefix);
    this.codec = options.codec ?? jsonBlockCodec;
  }

  private blockPath(hash: string): string {
    return `${this.prefix}${hash}.json`;
  }

  get(hash: string): Effect.Effect<ProllyNode | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const bytes = yield* this.objectStore.get(this.blockPath(hash));
      if (bytes === undefined) {
        return undefined;
      }
      const node = yield* this.codec.decode(bytes, `Prolly block ${hash}`);
      yield* verifyProllyBlock(hash, node);
      this.known.add(hash);
      return node;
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
    return Effect.gen({ self: this }, function* () {
      const bytes = yield* this.codec.encode(node);
      yield* this.objectStore.put(this.blockPath(hash), bytes);
      return this.known.add(hash);
    });
  }

  /** Clears the in-memory existence cache after GC deletes unreferenced blocks from the backing `ObjectStore`. */
  clearKnown(): void {
    this.known.clear();
  }
}

export class DurableObjectObjectStore implements ObjectStore {
  private readonly storage: DurableObjectStorageLike;
  private readonly prefix: string;

  constructor(storage: DurableObjectStorageLike, prefix = "") {
    this.storage = storage;
    this.prefix = prefix;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    const k = `${this.prefix}${path}`;
    return tryStore(async () =>
      copyBytes(await this.storage.get<Uint8Array>(k))
    );
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    const k = `${this.prefix}${path}`;
    return tryStore(() =>
      Promise.resolve(this.storage.put(k, new Uint8Array(data)))
    );
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    const key = `${this.prefix}${path}`;
    return Effect.flatMap(
      tryStore(() =>
        this.storage.transaction(async (txn) => {
          if ((await txn.get<Uint8Array>(key)) !== undefined) {
            return false;
          }
          await txn.put(key, new Uint8Array(data));
          return true;
        })
      ),
      (ok) => (ok ? Effect.void : Effect.fail(casConflict(path)))
    );
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    const p = `${this.prefix}${prefix}`;
    return tryStore(async () => {
      const m = await this.storage.list<Uint8Array>({ prefix: p });
      return [...m.keys()].map((k) => k.slice(this.prefix.length)).sort();
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    const k = `${this.prefix}${path}`;
    return tryStore(() =>
      Promise.resolve(this.storage.delete(k)).then(() => undefined)
    );
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const EMPTY_MANIFEST: ObjectStoreManifest = {
  checkpoints: [],
  lastCompactedRevision: 0,
  latestRevision: 0,
  manifestId: 0,
  pins: [],
  writerEpoch: 0,
};
