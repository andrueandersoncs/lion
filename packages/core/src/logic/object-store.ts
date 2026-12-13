/**
 * Content-addressed in-memory and pluggable object store for Prolly trees, snapshots, and LSM runs.
 */

import { Effect, Result } from "effect";
import {
  asLogicFailure,
  ConflictError,
  errorMessage,
  LogicError,
  logicError,
} from "@/errors/evaluation";
import {
  type JournalCheckpoint,
  type JournalEntry,
  type JournalStore,
  selectLatestCheckpoint,
} from "@/logic/journal";
import { entryInRange } from "@/logic/journal-kernel";
import {
  type BlockStore,
  collectProllyBlockHashes,
  type ProllyNode,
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
  decode: (bytes, label) => decodeJson<ProllyNode>(bytes, label),
  encode: (node) => Effect.sync(() => encodeJson(node)),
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
  /** Version 2 WAL tip. Absence selects the legacy revision-only key. */
  readonly walEpoch?: number;
  readonly writerEpoch: number;
}

interface StoredWalRecord {
  readonly entries?: readonly JournalEntry[];
  readonly entry?: JournalEntry;
  readonly previousEpoch?: number;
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

const parseSeqFromPath = (path: string): number =>
  Number.parseInt(path.slice(path.lastIndexOf("/") + 1), 10);

const replaceMemoryJournal = Symbol("replaceMemoryJournal");
const journalPath =
  /^(?:wal\/\d{20}(?:\.v2-\d+)?|checkpoints\/\d{20}(?:\.[a-f0-9-]{36})?|manifest\/\d{20})\.json$/u;
const checkpointKey = (prefix: string, rev: number) =>
  `${prefix}checkpoints/${padSeq(rev)}.${globalThis.crypto.randomUUID()}.json`;

const manifestFile = /(?:^|\/)manifest\/[^/]+\.json$/u;

const markCheckpoints = (
  store: ObjectStore,
  blocks: ObjectStoreBlockStore,
  paths: Iterable<string>
) =>
  Effect.gen(function* () {
    const live = new Set<string>();
    for (const path of paths) {
      const cp = yield* readJsonObject<JournalCheckpoint>(store, path, path);
      if (cp?.prollyRoot !== undefined) {
        yield* collectProllyBlockHashes(cp.prollyRoot, blocks, live);
      }
    }
    return live;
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
      if (!manifestFile.test(path)) {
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
    const liveHashes = yield* markCheckpoints(
      objectStore,
      blockStore,
      referencedCheckpoints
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
    return logicError(fp.message);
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
        return yield* logicError(
          objectStoreMsg("commit", `missing ${norm}${name}`)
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
    return logicError(objectStoreMsg("io", detail));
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
    optionalRange(bytes, start, end)
  );
};

const optionalRange = (
  bytes: Uint8Array | undefined,
  start: number,
  end?: number
) =>
  bytes === undefined
    ? Effect.succeed(undefined)
    : sliceByteRange(bytes, start, end);

/** Verifies at writable startup whether `store` enforces `putIfNotExists` (`If-None-Match: *`) by creating a unique scratch key twice and deleting it afterward. */
export const probeObjectStoreConditionalWrites = (
  store: ObjectStore,
  prefix = ""
): Effect.Effect<ConditionalWriteProbeResult, LogicError> => {
  const probePath = `${normalizePrefix(prefix)}_lion_cas_probe/${globalThis.crypto.randomUUID()}.json`;
  const payload = encodeJson({ probe: true });
  const insert = () => store.putIfNotExists(probePath, payload);
  const result = (supported: boolean) =>
    Effect.succeed<ConditionalWriteProbeResult>({
      mode: supported ? "multi_writer" : "single_writer",
      supported,
    });
  return Effect.acquireUseRelease(
    Effect.mapError(insert(), asLogicFailure),
    () =>
      Effect.matchEffect(insert(), {
        onFailure: (e) =>
          e._tag === "ConflictError" ? result(true) : Effect.fail(e),
        onSuccess: () => result(false),
      }),
    () => Effect.ignore(store.delete(probePath))
  );
};

/** Pure in-memory `ObjectStore` with atomic `putIfNotExists` CAS. */
export class MemoryObjectStore implements ObjectStore {
  private readonly objects = new Map<
    string,
    { readonly bytes: Uint8Array; readonly modifiedAtMs: number }
  >();
  private generation = 0;

  get size(): number {
    return this.objects.size;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.sync(() => copyBytes(this.objects.get(path)?.bytes));
  }

  getRange(
    path: string,
    start: number,
    end?: number
  ): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.suspend(() =>
      optionalRange(this.objects.get(path)?.bytes, start, end)
    );
  }

  private write(path: string, data: Uint8Array) {
    this.objects.set(path, {
      bytes: new Uint8Array(data),
      modifiedAtMs: Date.now(),
    });
    this.generation++;
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.sync(() => this.write(path, data));
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.suspend(() => {
      if (this.objects.has(path)) {
        return Effect.fail(casConflict(path));
      }
      this.write(path, data);
      return Effect.void;
    });
  }

  /** No other journal, pin or unowned block may share an erased allocation. */
  [replaceMemoryJournal](
    journal: ObjectStoreJournalStore,
    cp: JournalCheckpoint
  ) {
    return Effect.gen({ self: this }, function* () {
      const before = this.generation;
      const { prefix, blockStore } = journal;
      const current = yield* journal.readLatestManifest();
      if (
        current.pins.length ||
        current.latestRevision + 1 !== cp.revision ||
        current.writerEpoch !== journal.writerEpoch
      ) {
        return yield* logicError(
          "Cannot erase a pinned or changed object journal."
        );
      }
      const keys = [...this.objects.keys()];
      const checkpoints = keys.filter((k) =>
        k.startsWith(`${prefix}checkpoints/`)
      );
      const owned = yield* markCheckpoints(this, blockStore, checkpoints);
      const exclusive = keys.every(
        (k) =>
          (k.startsWith(prefix) && journalPath.test(k.slice(prefix.length))) ||
          (k.startsWith("blocks/") &&
            k.endsWith(".json") &&
            owned.has(k.slice(7, -5)))
      );
      const path = checkpointKey(prefix, cp.revision);
      const manifestId = current.manifestId + 1;
      const state = encodeJson(cp);
      const manifest = encodeJson({
        ...withCheckpoint(EMPTY_MANIFEST, path, cp),
        manifestId,
        writerEpoch: current.writerEpoch,
      });
      if (!exclusive || before !== this.generation) {
        return yield* logicError(
          "Physical excision requires an exclusive object store."
        );
      }
      this.objects.clear();
      this.write(path, state);
      this.write(`${prefix}manifest/${padSeq(manifestId)}.json`, manifest);
      blockStore.clearKnown();
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.sync(() =>
      [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort()
    );
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      this.generation++;
      this.objects.delete(path);
    });
  }

  stat(path: string) {
    return Effect.sync(() => {
      const obj = this.objects.get(path);
      return obj === undefined
        ? undefined
        : { modifiedAtMs: obj.modifiedAtMs, size: obj.bytes.byteLength };
    });
  }
}

const withCheckpoint = (
  state: ObjectStoreManifest,
  path: string,
  { revision, timestampMs }: JournalCheckpoint
): ObjectStoreManifest => {
  const checkpoints = state.checkpoints.filter(
    (cp) => cp.revision !== revision
  );
  checkpoints.push({ path, revision, timestampMs });
  return {
    ...state,
    checkpoints: checkpoints.sort((a, b) => a.revision - b.revision),
    lastCompactedRevision: Math.max(state.lastCompactedRevision, revision),
    latestRevision: Math.max(state.latestRevision, revision),
  };
};

/** `JournalStore` backed by an `ObjectStore` using SlateDB's manifest, `writerEpoch` CAS fencing, snapshot pins, and background compaction/GC. */
export class ObjectStoreJournalStore implements JournalStore {
  /** Shared content-addressed Prolly block store for incremental checkpoints and zero-copy clones. */
  readonly blockStore: ObjectStoreBlockStore;

  readonly objectStore: ObjectStore;

  readonly prefix: string;

  private _writerEpoch: number;

  private _fenced = false;

  private readonly writerInstanceId = globalThis.crypto.randomUUID();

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

  private seqPath(dir: string, seq: number, epoch?: number): string {
    const version = epoch === undefined ? "" : `.v2-${epoch}`;
    return `${this.prefix}${dir}/${padSeq(seq)}${version}.json`;
  }

  private read<T>(path: string) {
    return readJsonObject<T>(this.objectStore, path, path);
  }

  private fence() {
    this._fenced = true;
    return Effect.fail(fencedError(this._writerEpoch));
  }

  /** Reads the highest-numbered manifest from object storage. */
  readLatestManifest(): Effect.Effect<ObjectStoreManifest, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const latest = (yield* this.objectStore.list(
        `${this.prefix}manifest/`
      )).at(-1);
      if (latest === undefined) {
        return EMPTY_MANIFEST;
      }
      const state = yield* this.read<ObjectStoreManifest>(latest);
      if (
        !(state && Number.isSafeInteger(state.latestRevision)) ||
        state.latestRevision < 0
      ) {
        return yield* logicError("Missing listed journal manifest.");
      }
      return state;
    });
  }

  private updateManifest(
    mutate: (current: ObjectStoreManifest) => ObjectStoreManifest,
    enforceEpoch = false,
    expected?: number,
    base?: number
  ): Effect.Effect<ObjectStoreManifest, LogicError> {
    return Effect.gen({ self: this }, function* () {
      for (let attempt = 0; attempt < 32; attempt += 1) {
        const current = yield* this.readLatestManifest();
        if (base !== undefined && current.manifestId !== base) {
          return yield* logicError(
            objectStoreMsg("manifest", "CAS update failed")
          );
        }
        if (
          (enforceEpoch && current.writerEpoch !== this._writerEpoch) ||
          (expected !== undefined && current.latestRevision !== expected)
        ) {
          return yield* this.fence();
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
      return yield* logicError(objectStoreMsg("manifest", "CAS max retries"));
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

  private ensureActiveWriter(expected?: number) {
    return Effect.gen({ self: this }, function* () {
      if (this._writerEpoch === 0) {
        yield* this.claimWriter();
      }
      const head = yield* this.readLatestManifest();
      if (
        this._fenced ||
        head.writerEpoch !== this._writerEpoch ||
        (expected !== undefined && head.latestRevision !== expected)
      ) {
        return yield* this.fence();
      }
      return head;
    });
  }

  append(entry: JournalEntry): Effect.Effect<void, LogicError> {
    return this.appendBatch([entry]);
  }

  /** A batch lands at its revision and epoch. Only manifest CAS commits it. */
  appendBatch(
    entries: readonly JournalEntry[]
  ): Effect.Effect<void, LogicError> {
    const last = entries.at(-1);
    if (last === undefined) {
      return Effect.void;
    }
    return Effect.gen({ self: this }, function* () {
      const { walEpoch: previousEpoch } = yield* this.ensureActiveWriter(
        entries[0]?.baseRevision
      );
      yield* checkFailpoint("wal.put.before");
      const writeId = sha256Utf8(
        JSON.stringify({
          entries: entries.map(({ timestampMs: _, ...entry }) => entry),
          writerEpoch: this._writerEpoch,
          writerInstanceId: this.writerInstanceId,
        })
      );
      const record: StoredWalRecord = {
        ...(previousEpoch === undefined ? {} : { previousEpoch }),
        ...(entries.length === 1 ? { entry: last } : { entries }),
        writeId,
        writerEpoch: this._writerEpoch,
      };
      const walPath = this.seqPath("wal", last.revision, this._writerEpoch);
      const putResult = yield* Effect.result(
        this.objectStore.putIfNotExists(walPath, encodeJson(record))
      );
      if (Result.isFailure(putResult)) {
        if (putResult.failure._tag !== "ConflictError") {
          return yield* Effect.fail(putResult.failure);
        }
        const prior = yield* this.read<StoredWalRecord>(walPath);
        if (
          prior?.writeId !== writeId ||
          prior.writerEpoch !== this._writerEpoch
        ) {
          return yield* this.fence();
        }
      }
      yield* checkFailpoint("wal.put.after_before_manifest");
      return yield* this.updateManifest(
        (c) => ({
          ...c,
          latestRevision: last.revision,
          walEpoch: this._writerEpoch,
        }),
        true,
        entries[0]?.baseRevision
      );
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
      const cp = yield* this.read<JournalCheckpoint>(best.path);
      if (cp?.revision !== best.revision) {
        return yield* logicError("Missing or mismatched checkpoint.");
      }
      return cp;
    });
  }

  /** Follow only the manifest-published batch chain. WAL PUTs can outlive failed updates. */
  readRange(
    afterRevision: number,
    upToRevision?: number,
    /** Visited committed chunks in reverse order, for projection cursors. */
    onChunk?: (path: string) => void
  ): Effect.Effect<readonly JournalEntry[], LogicError> {
    return Effect.gen({ self: this }, function* () {
      const manifest = yield* this.readLatestManifest();
      const entries: JournalEntry[] = [];
      let { latestRevision: cursor, walEpoch: epoch } = manifest;
      while (cursor > afterRevision) {
        const path = this.seqPath("wal", cursor, epoch);
        const rec = yield* this.read<StoredWalRecord>(path);
        if (rec === undefined && cursor <= manifest.lastCompactedRevision) {
          break;
        }
        if (epoch !== undefined && rec?.writerEpoch !== epoch) {
          return yield* logicError("Invalid WAL epoch.");
        }
        epoch = rec?.previousEpoch;
        const batch = rec?.entries ?? (rec?.entry ? [rec.entry] : []);
        if (batch.length === 0) {
          return yield* logicError("Missing committed WAL batch.");
        }
        for (let i = batch.length - 1; i >= 0; i--) {
          const entry = batch[i] as JournalEntry;
          if (entry.revision !== cursor || entry.baseRevision !== cursor - 1) {
            return yield* logicError("Invalid WAL chain.");
          }
          if (entryInRange(cursor, afterRevision, upToRevision)) {
            entries.push(entry);
          }
          cursor -= 1;
        }
        onChunk?.(path);
      }
      return entries.reverse();
    });
  }

  replaceHistory(cp: JournalCheckpoint): Effect.Effect<void, LogicError> {
    const store = this.objectStore;
    if (!(store instanceof MemoryObjectStore)) {
      return logicError("This adapter cannot atomically erase history.");
    }
    return Effect.andThen(
      this.ensureActiveWriter(),
      store[replaceMemoryJournal](this, cp)
    );
  }

  saveCheckpoint(
    checkpoint: JournalCheckpoint
  ): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const head = yield* this.ensureActiveWriter();
      yield* checkFailpoint("checkpoint.put.before");
      const path = checkpointKey(this.prefix, checkpoint.revision);
      yield* Effect.mapError(
        this.objectStore.putIfNotExists(path, encodeJson(checkpoint)),
        asLogicFailure
      );
      yield* checkFailpoint("checkpoint.put.after_before_manifest");
      return yield* this.updateManifest(
        (current) => withCheckpoint(current, path, checkpoint),
        true,
        undefined,
        head.manifestId
      );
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

  /** A pin references a published manifest, even after a replacement at the same revision. */
  private retention(head: ObjectStoreManifest) {
    return Effect.gen({ self: this }, function* () {
      const retained = new Set(head.checkpoints.slice(-1).map((cp) => cp.path));
      let cutoff = head.lastCompactedRevision;
      for (const pin of head.pins) {
        const path = this.seqPath("manifest", pin.manifestId);
        const state =
          pin.manifestId === 0
            ? EMPTY_MANIFEST
            : yield* this.read<ObjectStoreManifest>(path);
        if (!state) {
          return yield* logicError("Missing listed journal manifest.");
        }
        const cp = selectLatestCheckpoint(state.checkpoints, pin.revision);
        if (cp) {
          retained.add(cp.path);
        }
        cutoff = Math.min(cutoff, cp?.revision ?? 0);
      }
      return { retained, cutoff };
    });
  }

  private retireAndReapCheckpoints(
    manifest: ObjectStoreManifest,
    graceMs: number,
    nowMs: number,
    dryRun: boolean
  ) {
    return Effect.gen({ self: this }, function* () {
      const { retained, cutoff } = yield* this.retention(manifest);
      let published = manifest;
      const previous = new Map(manifest.retired?.map((r) => [r.path, r]));
      const due: string[] = [];
      const retired: RetiredObject[] = [];
      const files = yield* this.objectStore.list(`${this.prefix}checkpoints/`);
      for (const path of files) {
        if (
          retained.has(path) ||
          !journalPath.test(path.slice(this.prefix.length))
        ) {
          continue;
        }
        const record = previous.get(path) ?? {
          path,
          retiredAtMs: nowMs,
          retiredInManifest: manifest.manifestId,
        };
        if (nowMs - record.retiredAtMs >= graceMs) {
          due.push(path);
        } else {
          retired.push(record);
        }
      }
      // Advance this exact manifest before reaping. A pending checkpoint then cannot publish a deleted object.
      const checkpoints = manifest.checkpoints.filter((cp) =>
        retained.has(cp.path)
      );
      if (
        !dryRun &&
        (due.length ||
          retired.length !== previous.size ||
          checkpoints.length !== manifest.checkpoints.length)
      ) {
        published = yield* this.updateManifest(
          (current) => ({ ...current, checkpoints, retired }),
          false,
          undefined,
          manifest.manifestId
        );
        for (const path of due) {
          yield* this.objectStore.delete(path);
        }
      }
      return {
        cutoff,
        deletedCheckpoints: due.length,
        manifest: published,
        skippedGrace: retired.length,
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
      const { objectStore: store, prefix } = this;
      let skippedGrace = reaped.skippedGrace;
      const sweep = (dir: string, obsolete: (id: number) => boolean) =>
        Effect.gen(function* () {
          let count = 0;
          for (const path of yield* store.list(prefix + dir)) {
            if (!obsolete(parseSeqFromPath(path))) {
              continue;
            }
            if (yield* isWithinOrphanGrace(store, path, graceMs, nowMs)) {
              skippedGrace++;
              continue;
            }
            if (!dryRun) {
              yield* store.delete(path);
            }
            count++;
          }
          return count;
        });
      const pinned = new Set(manifest.pins.map((p) => p.manifestId));
      const deletedManifests = yield* sweep(
        "manifest/",
        (id) => id < manifest.manifestId && !pinned.has(id)
      );
      const cutoff = reaped.cutoff;
      const deletedWalObjects = yield* sweep("wal/", (rev) => rev <= cutoff);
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
        deletedManifests,
        deletedWalObjects,
        dryRun,
        manifestId: manifest.manifestId,
        skippedGrace,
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
      const path = clone.seqPath("manifest", 1);
      yield* Effect.mapError(
        this.objectStore.putIfNotExists(path, encodeJson(seedManifest)),
        asLogicFailure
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
