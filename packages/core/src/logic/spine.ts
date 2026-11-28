/**
 * Out-of-core paged LSM relation spine (`LsmSpine`) for Lion.
 *
 * Inspired by Feldera's DBSP `Spine` and SlateDB's object-store LSM:
 * - Bounded in-memory Z-set memtable (`weight > 0` insertions, `weight < 0`
 *   retractions/tombstones) that automatically flushes into immutable,
 *   content-addressed Prolly SST runs in any `BlockStore`.
 * - Bounded LRU block cache (`CachedBlockStore`) keeping resident heap
 *   strictly capped regardless of total dataset size.
 * - Lazy paged secondary column indexes using O(log N + K) Prolly prefix scans.
 * - Tiered compaction summing Z-set weights and dropping cancelled tombstones.
 */
import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import type { LogicDatabase } from "@/logic/database";
import { type Tuple, TupleSet } from "@/logic/model";
import { type ObjectStore, ObjectStoreBlockStore } from "@/logic/object-store";
import {
  type BlockCacheStats,
  type BlockStore,
  buildProllyTree,
  CachedBlockStore,
  getProllyEntry,
  MemoryBlockStore,
  type ProllyEntry,
  type ProllyOptions,
  type ProllyRoot,
  readProllyEntries,
  scanProllyRange,
} from "@/logic/prolly";
import { valueKey } from "@/logic/terms";

export interface SpineEntry {
  readonly tuple: Tuple;
  readonly weight: number;
}

export interface SpineOptions {
  /** Merge runs automatically once `runCount >= compactionThreshold` (default 4). */
  readonly compactionThreshold?: number;
  /** Maximum Prolly blocks kept resident in the LRU cache (default 256). */
  readonly maxCachedBlocks?: number;
  /** Flush the memtable once it holds this many distinct keys (default 256). */
  readonly memtableLimit?: number;
  /** Chunk sizing options forwarded to the underlying Prolly SST runs. */
  readonly prollyOptions?: ProllyOptions;
}

export interface SpineStats {
  readonly cache: BlockCacheStats;
  readonly indexCount: number;
  readonly memtableSize: number;
  readonly runCount: number;
  readonly totalRunEntries: number;
}

/** Serializable pointer to a persisted `LsmSpine`'s immutable Prolly SST runs. */
export interface SpineManifest {
  readonly kind: "lion-spine-manifest";
  readonly runs: readonly ProllyRoot[];
  readonly version: 1;
}

interface EncodedSpineRow {
  readonly k: string;
  readonly t: unknown;
  readonly w: number;
}

interface MemRow {
  readonly tuple: Tuple;
  weight: number;
}

const DEFAULT_MEMTABLE_LIMIT = 256;
const DEFAULT_COMPACTION_THRESHOLD = 4;
const DEFAULT_MAX_CACHED_BLOCKS = 256;

const encodeRow = (key: string, tuple: Tuple, weight: number): string =>
  JSON.stringify({ k: key, t: encodeWire(tuple), w: weight });

const corruptSpineRow = (detail: string) =>
  new LogicError({ message: `Corrupt spine row: ${detail}.` });

const decodeRow = (
  raw: string
): Effect.Effect<
  { readonly key: string; readonly tuple: Tuple; readonly weight: number },
  LogicError
> =>
  Effect.gen(function* () {
    const parsed = yield* Effect.try({
      catch: (error) =>
        corruptSpineRow(error instanceof Error ? error.message : String(error)),
      try: () => JSON.parse(raw) as EncodedSpineRow,
    });
    const decoded = yield* decodeWire(parsed.t).pipe(
      Effect.mapError((err) => corruptSpineRow(err.message))
    );
    return {
      key: parsed.k,
      tuple: decoded as Tuple,
      weight: parsed.w,
    };
  });

const projectKey = (positions: readonly number[], tuple: Tuple): string =>
  valueKey(positions.map((pos) => tuple[pos]));

const mergeWeight = (
  acc: Map<string, MemRow>,
  key: string,
  tuple: Tuple,
  delta: number
): void => {
  const existing = acc.get(key);
  if (existing === undefined) {
    acc.set(key, { tuple, weight: delta });
  } else {
    existing.weight += delta;
  }
};

const entriesToLive = (
  acc: ReadonlyMap<string, MemRow>,
  limit?: number
): SpineEntry[] => {
  const out: SpineEntry[] = [];
  for (const row of acc.values()) {
    if (row.weight > 0) {
      out.push({ tuple: row.tuple, weight: row.weight });
      if (limit !== undefined && out.length >= limit) {
        break;
      }
    }
  }
  return out;
};

/**
 * Paged LSM Z-set spine storing tuples across a bounded memtable and
 * immutable Prolly SST runs in any `BlockStore`.
 */
export class LsmSpine {
  readonly cache: CachedBlockStore;
  private readonly memtable = new Map<string, MemRow>();
  private runs: ProllyRoot[] = [];
  private readonly indexRuns = new Map<string, Map<string, ProllyRoot>>();
  private readonly memtableLimit: number;
  private readonly compactionThreshold: number;
  private readonly prollyOptions: ProllyOptions;

  constructor(
    backing: BlockStore = new MemoryBlockStore(),
    options: SpineOptions = {}
  ) {
    this.cache = new CachedBlockStore(
      backing,
      options.maxCachedBlocks ?? DEFAULT_MAX_CACHED_BLOCKS
    );
    this.memtableLimit = Math.max(
      1,
      options.memtableLimit ?? DEFAULT_MEMTABLE_LIMIT
    );
    this.compactionThreshold = Math.max(
      2,
      options.compactionThreshold ?? DEFAULT_COMPACTION_THRESHOLD
    );
    this.prollyOptions = options.prollyOptions ?? {};
  }

  /** Builds a spine populated from an existing in-memory `TupleSet`. */
  static fromTupleSet(
    tuples: TupleSet,
    backing: BlockStore = new MemoryBlockStore(),
    options: SpineOptions = {}
  ): Effect.Effect<LsmSpine, LogicError> {
    return Effect.gen(function* () {
      const spine = new LsmSpine(backing, options);
      const batch: SpineEntry[] = [];
      for (const [key, tuple] of tuples.keyed()) {
        batch.push({ tuple, weight: tuples.weightOf(key) });
      }
      yield* spine.applyBatch(batch);
      yield* spine.flush();
      return spine;
    });
  }

  stats(): SpineStats {
    let totalRunEntries = 0;
    for (const run of this.runs) {
      totalRunEntries += run.count;
    }
    return {
      cache: this.cache.stats(),
      indexCount: this.indexRuns.size,
      memtableSize: this.memtable.size,
      runCount: this.runs.length,
      totalRunEntries,
    };
  }

  /** Adds `weight` (default 1) to `tuple`, flushing/compacting when thresholds trigger. */
  add(tuple: Tuple, weight = 1): Effect.Effect<void, LogicError> {
    if (weight === 0) {
      return Effect.void;
    }
    return this.applyBatch([{ tuple, weight }]);
  }

  /** Retracts `weight` (default 1) from `tuple` by recording a negative Z-set delta. */
  remove(tuple: Tuple, weight = 1): Effect.Effect<void, LogicError> {
    if (weight === 0) {
      return Effect.void;
    }
    return this.applyBatch([{ tuple, weight: -Math.abs(weight) }]);
  }

  /** Applies a batch of Z-set weighted tuple mutations to the spine. */
  applyBatch(entries: readonly SpineEntry[]): Effect.Effect<void, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      for (const { tuple, weight } of entries) {
        if (weight === 0) {
          continue;
        }
        const key = valueKey(tuple);
        mergeWeight(self.memtable, key, tuple, weight);
        if (self.memtable.size >= self.memtableLimit) {
          yield* self.flush();
        }
      }
    });
  }

  /** Flushes the in-memory memtable into an immutable sorted Prolly SST run. */
  flush(): Effect.Effect<ProllyRoot | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      if (self.memtable.size === 0) {
        return undefined;
      }
      const entries: ProllyEntry[] = [];
      for (const [key, row] of self.memtable) {
        if (row.weight !== 0) {
          entries.push({ key, value: encodeRow(key, row.tuple, row.weight) });
        }
      }
      self.memtable.clear();
      if (entries.length === 0) {
        return undefined;
      }
      const root = yield* buildProllyTree(
        entries,
        self.cache,
        self.prollyOptions
      );
      self.runs = [root, ...self.runs];
      if (self.runs.length >= self.compactionThreshold) {
        yield* self.compact();
      }
      return root;
    });
  }

  /**
   * Merges all flushed SST runs into a single sorted Prolly run, summing
   * Z-set weights and discarding cancelled (`weight <= 0`) tombstones.
   */
  compact(): Effect.Effect<ProllyRoot | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      if (self.runs.length <= 1) {
        return self.runs[0];
      }
      const merged = new Map<string, MemRow>();
      for (const run of self.runs) {
        const entries = yield* readProllyEntries(run, self.cache);
        for (const entry of entries) {
          const decoded = yield* decodeRow(entry.value);
          mergeWeight(merged, decoded.key, decoded.tuple, decoded.weight);
        }
      }
      const live: ProllyEntry[] = [];
      for (const [key, row] of merged) {
        if (row.weight > 0) {
          live.push({ key, value: encodeRow(key, row.tuple, row.weight) });
        }
      }
      self.indexRuns.clear();
      if (live.length === 0) {
        self.runs = [];
        return undefined;
      }
      const compacted = yield* buildProllyTree(
        live,
        self.cache,
        self.prollyOptions
      );
      self.runs = [compacted];
      return compacted;
    });
  }

  /** Computes the net Z-set weight of `tuple` in O(runs * log N) block reads. */
  weightOf(tuple: Tuple): Effect.Effect<number, LogicError> {
    const self = this;
    const key = valueKey(tuple);
    return Effect.gen(function* () {
      let total = self.memtable.get(key)?.weight ?? 0;
      for (const run of self.runs) {
        const raw = yield* getProllyEntry(run, key, self.cache);
        if (raw !== undefined) {
          const decoded = yield* decodeRow(raw);
          total += decoded.weight;
        }
      }
      return Math.max(0, total);
    });
  }

  /** Returns true when `tuple` has positive net weight in the spine. */
  has(tuple: Tuple): Effect.Effect<boolean, LogicError> {
    return Effect.map(this.weightOf(tuple), (w) => w > 0);
  }

  /** Streams all live tuples (net weight > 0) across memtable and all runs. */
  scan(
    options: { readonly limit?: number } = {}
  ): Effect.Effect<readonly SpineEntry[], LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const acc = new Map<string, MemRow>();
      for (const [key, row] of self.memtable) {
        acc.set(key, { tuple: row.tuple, weight: row.weight });
      }
      for (const run of self.runs) {
        const entries = yield* readProllyEntries(run, self.cache);
        for (const entry of entries) {
          const decoded = yield* decodeRow(entry.value);
          mergeWeight(acc, decoded.key, decoded.tuple, decoded.weight);
        }
      }
      return entriesToLive(acc, options.limit);
    });
  }

  private ensureIndexRun(
    indexKey: string,
    positions: readonly number[],
    run: ProllyRoot
  ): Effect.Effect<ProllyRoot, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      let byRun = self.indexRuns.get(indexKey);
      if (byRun === undefined) {
        byRun = new Map<string, ProllyRoot>();
        self.indexRuns.set(indexKey, byRun);
      }
      const existing = byRun.get(run.hash);
      if (existing !== undefined) {
        return existing;
      }
      const rawEntries = yield* readProllyEntries(run, self.cache);
      const indexed: ProllyEntry[] = [];
      for (const entry of rawEntries) {
        const decoded = yield* decodeRow(entry.value);
        const idxPrefix = projectKey(positions, decoded.tuple);
        indexed.push({
          key: `${idxPrefix}\0${decoded.key}`,
          value: entry.value,
        });
      }
      const idxRoot = yield* buildProllyTree(
        indexed,
        self.cache,
        self.prollyOptions
      );
      byRun.set(run.hash, idxRoot);
      return idxRoot;
    });
  }

  /**
   * Paged index lookup matching tuples whose columns at `positions` equal
   * `values`, reading only O(log N + K) Prolly blocks per run via prefix scan.
   */
  lookup(
    positions: readonly number[],
    values: readonly unknown[]
  ): Effect.Effect<readonly Tuple[], LogicError> {
    const self = this;
    if (positions.length === 0) {
      return Effect.map(this.scan(), (entries) =>
        entries.map((entry) => entry.tuple)
      );
    }
    const indexKey = positions.join(",");
    const targetPrefix = valueKey(values);
    const scanPrefix = `${targetPrefix}\0`;
    return Effect.gen(function* () {
      const acc = new Map<string, MemRow>();
      for (const [key, row] of self.memtable) {
        if (projectKey(positions, row.tuple) === targetPrefix) {
          acc.set(key, { tuple: row.tuple, weight: row.weight });
        }
      }
      for (const run of self.runs) {
        const idxRun = yield* self.ensureIndexRun(indexKey, positions, run);
        const matches = yield* scanProllyRange(idxRun, self.cache, {
          prefix: scanPrefix,
        });
        for (const match of matches) {
          const decoded = yield* decodeRow(match.value);
          mergeWeight(acc, decoded.key, decoded.tuple, decoded.weight);
        }
      }
      return entriesToLive(acc).map((entry) => entry.tuple);
    });
  }

  /** Restores an `LsmSpine` from a persisted `SpineManifest` in O(1) without reading tuples. */
  static loadManifest(
    manifest: SpineManifest,
    backing: BlockStore,
    options: SpineOptions = {}
  ): LsmSpine {
    const spine = new LsmSpine(backing, options);
    spine.runs = [...manifest.runs];
    return spine;
  }

  /** Flushes any buffered memtable rows and returns a serializable `SpineManifest`. */
  saveManifest(): Effect.Effect<SpineManifest, LogicError> {
    return Effect.map(this.flush(), () => ({
      kind: "lion-spine-manifest" as const,
      runs: [...this.runs],
      version: 1 as const,
    }));
  }

  /** Materializes all live tuples in this spine into an in-memory `TupleSet`. */
  toTupleSet(): Effect.Effect<TupleSet, LogicError> {
    return Effect.map(this.scan(), (entries) => {
      const set = new TupleSet();
      for (const entry of entries) {
        set.weigh(valueKey(entry.tuple), entry.tuple, entry.weight);
      }
      return set;
    });
  }
}

/**
 * Spills all base facts of `relationName` in `database` out of heap into a
 * flushed `LsmSpine` backed by `backing`.
 */
export const spillDatabaseRelation = (
  database: LogicDatabase,
  relationName: string,
  backing: BlockStore = new MemoryBlockStore(),
  options: SpineOptions = {}
): Effect.Effect<LsmSpine, LogicError> => {
  const rows = database.facts.get(relationName);
  if (rows === undefined) {
    return Effect.fail(
      new LogicError({
        message: `Relation "${relationName}" is not declared here.`,
      })
    );
  }
  return LsmSpine.fromTupleSet(rows, backing, options);
};

/**
 * Spills `relationName` into an attached `LsmSpine` and clears its in-memory
 * `TupleSet` so Datalog queries can run transparently over out-of-core paged
 * storage with O(log N + K) direct indexed lookups and demand hydration.
 */
export const spillRelation = (
  database: LogicDatabase,
  relationName: string,
  backing: BlockStore = new MemoryBlockStore(),
  options: SpineOptions = {}
): Effect.Effect<LsmSpine, LogicError> =>
  Effect.gen(function* () {
    const spine = yield* spillDatabaseRelation(
      database,
      relationName,
      backing,
      options
    );
    database.spines.set(relationName, spine);
    database.hydratedSpines.delete(relationName);
    database.facts.set(relationName, new TupleSet());
    database.model = undefined;
    database.goals.clear();
    return spine;
  });

/**
 * Evicts hydrated tuples of spilled relations back out of `database.facts`
 * (and clears derived models) so resident heap returns to bounded LRU cache.
 */
export const evictSpilledRelations = (
  database: LogicDatabase,
  relationNames?: readonly string[]
): number => {
  const targets = relationNames ?? [...database.hydratedSpines];
  let evicted = 0;
  for (const name of targets) {
    if (database.spines.has(name) && database.hydratedSpines.has(name)) {
      database.facts.set(name, new TupleSet());
      database.hydratedSpines.delete(name);
      evicted += 1;
    }
  }
  if (evicted > 0) {
    database.model = undefined;
    database.goals.clear();
  }
  return evicted;
};

/**
 * Hydrates a paged slice (matching `positions = values`, or all rows when
 * omitted) from `spine` into `database`'s base facts for `relationName`.
 */
export const hydrateRelationSlice = (
  spine: LsmSpine,
  database: LogicDatabase,
  relationName: string,
  filter?: {
    readonly positions: readonly number[];
    readonly values: readonly unknown[];
  },
  replace = false
): Effect.Effect<number, LogicError> =>
  Effect.gen(function* () {
    const rows = database.facts.get(relationName);
    if (rows === undefined) {
      return yield* Effect.fail(
        new LogicError({
          message: `Relation "${relationName}" is not declared here.`,
        })
      );
    }
    const tuples =
      filter === undefined
        ? (yield* spine.scan()).map((e) => e.tuple)
        : yield* spine.lookup(filter.positions, filter.values);
    const target = replace ? new TupleSet() : rows;
    let added = 0;
    for (const tuple of tuples) {
      if (target.add(tuple)) {
        added += 1;
      }
    }
    if (replace) {
      database.facts.set(relationName, target);
    }
    if (added > 0 || replace) {
      database.model = undefined;
      database.goals.clear();
      database.revision += 1;
    }
    return added;
  });

const spineEncoder = new TextEncoder();
const spineDecoder = new TextDecoder();

/**
 * Flushes `spine` and persists its tiny `SpineManifest` into `objectStore`
 * (e.g. `"spines/edges.json"`). Paired with `ObjectStoreBlockStore(objectStore, "blocks/")`,
 * its Prolly blocks are automatically protected by `sweepUnreferencedBlocks`.
 */
export const saveSpineToObjectStore = (
  spine: LsmSpine,
  objectStore: ObjectStore,
  path: string
): Effect.Effect<SpineManifest, LogicError> =>
  Effect.gen(function* () {
    const manifest = yield* spine.saveManifest();
    yield* objectStore.put(path, spineEncoder.encode(JSON.stringify(manifest)));
    return manifest;
  });

/**
 * Loads an `LsmSpine` manifest from `objectStore` in O(1) backed by shared
 * `blocks/` storage, or returns `undefined` if `path` does not exist.
 */
export const loadSpineFromObjectStore = (
  objectStore: ObjectStore,
  path: string,
  options: SpineOptions = {}
): Effect.Effect<LsmSpine | undefined, LogicError> =>
  Effect.gen(function* () {
    const bytes = yield* objectStore.get(path);
    if (bytes === undefined) {
      return undefined;
    }
    const manifest = yield* Effect.try({
      catch: (error) =>
        corruptSpineRow(error instanceof Error ? error.message : String(error)),
      try: () => JSON.parse(spineDecoder.decode(bytes)) as SpineManifest,
    });
    const blockStore = new ObjectStoreBlockStore(objectStore, "blocks/");
    return LsmSpine.loadManifest(manifest, blockStore, options);
  });
