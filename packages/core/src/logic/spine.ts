/**
 * LSM-tree / Z-set storage spine with memtable flushing, sorted runs, block cache, and pushdown probes.
 */

import { Effect } from "effect";
import { errorMessage, LogicError } from "@/errors/evaluation";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import {
  type BlockCodec,
  columnarBlockCodec,
} from "@/logic/columnar-block-codec";
import { invalidateDatabaseModel, type LogicDatabase } from "@/logic/database";
import { type Tuple, TupleSet } from "@/logic/model";
import {
  type ObjectStore,
  ObjectStoreBlockStore,
  readJsonObject,
  writeJsonObject,
} from "@/logic/object-store";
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
  prollyOpError,
  readProllyEntries,
  scanProllyRange,
} from "@/logic/prolly";
import { relationNotDeclaredMsg } from "@/logic/query-options";
import {
  clampCompactionThreshold,
  clampLiveWeight,
  clampMaxCachedBlocks,
  clampMemtableLimit,
  clampStringBoundChars,
  classifyTagStatus,
  DEFAULT_STRING_BOUND_CHARS,
  isDominantTagLayer,
  retractWeightDelta,
  shouldCompactRuns,
  shouldFlushMemtable,
  shouldKeepFullHiBound,
  type TagStatus,
  UTF16_MAX_CHAR,
  zoneContainsPoint,
  zoneMayOverlap,
  zsetWeightStep,
} from "@/logic/spine-kernel";
import { getOrSet, projectKey, valueKey } from "@/logic/terms";
import { isNumber, toNearest } from "@/numbers/exact";

export {
  type BlockCodec,
  type ColumnarBlockCodecOptions,
  columnarBlockCodec,
  createColumnarBlockCodec,
  decodeProllyBlock,
  encodeProllyBlock,
  inspectProllyBlock,
  isColumnarBlockV2,
  type ProllyBlockInfo,
  v1BlockCodec,
} from "@/logic/columnar-block-codec";

export interface SpineEntry {
  readonly tuple: Tuple;
  readonly weight: number;
}

export interface SpineOptions {
  /** Optional Prolly block codec used when loading from an `ObjectStore` (defaults to `columnarBlockCodec`). */
  readonly blockCodec?: BlockCodec;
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

export interface SpineManifest {
  readonly kind: "lion-spine-manifest";
  readonly runMeta?: Readonly<Record<string, SpineRunMeta>>;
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

export interface SpineZoneMap {
  readonly max: number;
  readonly min: number;
}

export interface SpineStringZoneMap {
  readonly max: string;
  readonly min: string;
}

export interface SpineTagCount {
  readonly asserted: number;
  readonly retracted: number;
}

export interface SpineRunMeta {
  readonly bloom: readonly number[];
  readonly bloomBits: number;
  readonly colTagCounts?: Readonly<
    Record<string, Readonly<Record<string, SpineTagCount>>>
  >;
  readonly strZoneMaps?: Readonly<Record<string, SpineStringZoneMap>>;
  readonly zoneMaps: Readonly<Record<string, SpineZoneMap>>;
}

const DEFAULT_MEMTABLE_LIMIT = 256;

const DEFAULT_COMPACTION_THRESHOLD = 4;

const DEFAULT_MAX_CACHED_BLOCKS = 256;

const BLOOM_BITS = 256;

const BLOOM_SEEDS = [17, 131, 257] as const;

const truncateStringLo = (value: string, maxChars: number): string => {
  const n = clampStringBoundChars(maxChars);
  return value.length <= n ? value : value.slice(0, n);
};

const truncateStringHi = (value: string, maxChars: number): string => {
  const n = clampStringBoundChars(maxChars);
  const charAtN = value.length <= n ? -1 : value.charCodeAt(n);
  return shouldKeepFullHiBound(value.length, n, charAtN)
    ? value
    : `${value.slice(0, n)}${String.fromCharCode(UTF16_MAX_CHAR)}`;
};

/** Classifies a column value tag across deduplicated Z-set layer headers as active, open, or inactive without scanning SST blocks. */
export const classifyColumnTagAcrossLayers = (
  layers: readonly SpineTagCount[]
): TagStatus => {
  let totalRetracted = 0;
  let hasAnyAsserted = false;
  for (const layer of layers) {
    totalRetracted += layer.retracted;
    if (layer.asserted > 0) {
      hasAnyAsserted = true;
    }
  }
  let hasDominant = false;
  for (const layer of layers) {
    if (isDominantTagLayer(layer.asserted, totalRetracted - layer.retracted)) {
      hasDominant = true;
    }
  }
  return classifyTagStatus(hasDominant, hasAnyAsserted);
};

const runMayMatchPositions = (
  meta: SpineRunMeta | undefined,
  positions: readonly number[],
  values: readonly unknown[]
): boolean => {
  if (meta === undefined) {
    return true;
  }
  for (let i = 0; i < positions.length; i += 1) {
    const pos = positions[i] as number;
    const val = values[i];
    if (!bloomMayContain(meta, `${pos}:${valueKey(val)}`)) {
      return false;
    }
    if (isNumber(val)) {
      const zm = meta.zoneMaps[`${pos}`];
      if (
        zm !== undefined &&
        !zoneContainsPoint(zm.min, zm.max, toNearest(val))
      ) {
        return false;
      }
    }
    if (typeof val === "string") {
      const strZones = meta.strZoneMaps;
      if (strZones !== undefined) {
        const szm = strZones[`${pos}`];
        if (szm !== undefined && (val < szm.min || val > szm.max)) {
          return false;
        }
      }
    }
  }
  return true;
};

const buildRunMeta = (
  rows: readonly (readonly [string, MemRow])[]
): SpineRunMeta => {
  const words = new Array<number>(BLOOM_BITS / 32).fill(0);
  const zoneMaps = {} as Record<string, SpineZoneMap>;
  const strZoneMaps = {} as Record<string, SpineStringZoneMap>;
  const colTagCounts = {} as Record<string, Record<string, SpineTagCount>>;
  for (const [key, row] of rows) {
    bloomAdd(words, BLOOM_BITS, key);
    for (let i = 0; i < row.tuple.length; i += 1) {
      const val = row.tuple[i];
      const colKey = `${i}`;
      const tag = typeof val;
      const colTags =
        colTagCounts[colKey] === undefined
          ? ({} as Record<string, SpineTagCount>)
          : (colTagCounts[colKey] as Record<string, SpineTagCount>);
      colTagCounts[colKey] = colTags;
      const prevTag = colTags[tag];
      colTags[tag] = {
        asserted:
          (prevTag === undefined ? 0 : prevTag.asserted) +
          (row.weight > 0 ? 1 : 0),
        retracted:
          (prevTag === undefined ? 0 : prevTag.retracted) +
          (row.weight < 0 ? 1 : 0),
      };
      bloomAdd(words, BLOOM_BITS, `${i}:${valueKey(val)}`);
      if (isNumber(val)) {
        const num = toNearest(val);
        const prev = zoneMaps[colKey];
        zoneMaps[colKey] =
          prev === undefined
            ? { max: num, min: num }
            : { max: Math.max(prev.max, num), min: Math.min(prev.min, num) };
      }
      if (tag === "string") {
        const strVal = val as string;
        const lo = truncateStringLo(strVal, DEFAULT_STRING_BOUND_CHARS);
        const hi = truncateStringHi(strVal, DEFAULT_STRING_BOUND_CHARS);
        const prevStr = strZoneMaps[colKey];
        strZoneMaps[colKey] =
          prevStr === undefined
            ? { max: hi, min: lo }
            : {
                max: hi > prevStr.max ? hi : prevStr.max,
                min: lo < prevStr.min ? lo : prevStr.min,
              };
      }
    }
  }
  return {
    bloom: words,
    bloomBits: BLOOM_BITS,
    colTagCounts,
    strZoneMaps,
    zoneMaps,
  };
};

const bloomMayContain = (meta: SpineRunMeta, key: string): boolean => {
  for (const seed of BLOOM_SEEDS) {
    const bit = bloomBit(key, seed, meta.bloomBits);
    const word = meta.bloom[bit >>> 5] ?? 0;
    if ((word & (1 << (bit & 31))) === 0) {
      return false;
    }
  }
  return true;
};

const bloomAdd = (words: number[], bits: number, key: string): void => {
  for (const seed of BLOOM_SEEDS) {
    const bit = bloomBit(key, seed, bits);
    const wordIdx = bit >>> 5;
    words[wordIdx] = (words[wordIdx] ?? 0) | (1 << (bit & 31));
  }
};

const bloomBit = (key: string, seed: number, bits: number): number => {
  let h = seed;
  for (let i = 0; i < key.length; i += 1) {
    h = (h * 31 + key.charCodeAt(i)) % bits;
  }
  return h;
};

const encodeRow = (key: string, tuple: Tuple, weight: number): string =>
  JSON.stringify({ k: key, t: encodeWire(tuple), w: weight });

const corruptSpineRow = (detail: string) =>
  prollyOpError("read", `spine ${detail}`);

const decodeRow = (
  raw: string
): Effect.Effect<
  { readonly key: string; readonly tuple: Tuple; readonly weight: number },
  LogicError
> =>
  Effect.gen(function* () {
    const parsed = yield* Effect.try({
      catch: (error) => corruptSpineRow(errorMessage(error)),
      try: () => JSON.parse(raw) as EncodedSpineRow,
    });
    const decoded = yield* decodeWire(parsed.t).pipe(
      Effect.mapError((err) => corruptSpineRow(err.message))
    );
    return { key: parsed.k, tuple: decoded as Tuple, weight: parsed.w };
  });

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
    existing.weight = zsetWeightStep(existing.weight, delta);
  }
};

const mergeEncodedEntries = (
  entries: readonly ProllyEntry[],
  acc: Map<string, MemRow>
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    for (const entry of entries) {
      const decoded = yield* decodeRow(entry.value);
      mergeWeight(acc, decoded.key, decoded.tuple, decoded.weight);
    }
  });

const requireRelationRows = (
  database: LogicDatabase,
  relationName: string
): Effect.Effect<TupleSet, LogicError> => {
  const rows = database.facts.get(relationName);
  return rows === undefined
    ? Effect.fail(
        new LogicError({ message: relationNotDeclaredMsg(relationName) })
      )
    : Effect.succeed(rows);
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

/** Spills all base facts of `relationName` in `database` out of heap into a flushed `LsmSpine` backed by `backing`. */
export const spillDatabaseRelation = (
  database: LogicDatabase,
  relationName: string,
  backing: BlockStore = new MemoryBlockStore(),
  options: SpineOptions = {}
): Effect.Effect<LsmSpine, LogicError> =>
  Effect.flatMap(requireRelationRows(database, relationName), (rows) =>
    LsmSpine.fromTupleSet(rows, backing, options)
  );

/** Spills `relationName` into an attached `LsmSpine` and clears its in-memory `TupleSet` so Datalog queries can run transparently over out-of-core paged storage with O(log N + K) direct indexed lookups and demand hydration. */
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
    invalidateDatabaseModel(database);
    return spine;
  });

/** Evicts hydrated tuples of spilled relations back out of `database.facts` (and clears derived models) so resident heap returns to bounded LRU cache. */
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
    invalidateDatabaseModel(database);
  }
  return evicted;
};

/** Hydrates a paged slice (matching `positions = values`, or all rows when omitted) from `spine` into `database`'s base facts for `relationName`. */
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
    const rows = yield* requireRelationRows(database, relationName);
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
      invalidateDatabaseModel(database);
      database.revision += 1;
    }
    return added;
  });

export const saveSpineToObjectStore = (
  spine: LsmSpine,
  objectStore: ObjectStore,
  path: string
): Effect.Effect<SpineManifest, LogicError> =>
  Effect.flatMap(spine.saveManifest(), (manifest) =>
    Effect.as(writeJsonObject(objectStore, path, manifest), manifest)
  );

/** Loads an `LsmSpine` manifest from `objectStore` in O(1) backed by shared `blocks/` storage, or returns `undefined` if `path` does not exist. */
export const loadSpineFromObjectStore = (
  objectStore: ObjectStore,
  path: string,
  options: SpineOptions = {}
): Effect.Effect<LsmSpine | undefined, LogicError> =>
  Effect.map(
    readJsonObject<SpineManifest>(objectStore, path, path, corruptSpineRow),
    (manifest) =>
      manifest === undefined
        ? undefined
        : LsmSpine.loadManifest(
            manifest,
            new ObjectStoreBlockStore(objectStore, "blocks/", {
              codec: options.blockCodec ?? columnarBlockCodec,
            }),
            options
          )
  );

/** Paged LSM Z-set spine storing tuples across a bounded memtable and immutable Prolly SST runs in any `BlockStore`. */
export class LsmSpine {
  readonly cache: CachedBlockStore;

  private readonly memtable = new Map<string, MemRow>();

  private runs: ProllyRoot[] = [];

  private readonly runMeta = new Map<string, SpineRunMeta>();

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
      clampMaxCachedBlocks(options.maxCachedBlocks ?? DEFAULT_MAX_CACHED_BLOCKS)
    );
    this.memtableLimit = clampMemtableLimit(
      options.memtableLimit ?? DEFAULT_MEMTABLE_LIMIT
    );
    this.compactionThreshold = clampCompactionThreshold(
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
    return weight === 0 ? Effect.void : this.applyBatch([{ tuple, weight }]);
  }

  /** Retracts `weight` (default 1) from `tuple` by recording a negative Z-set delta. */
  remove(tuple: Tuple, weight = 1): Effect.Effect<void, LogicError> {
    return this.add(tuple, retractWeightDelta(weight));
  }

  /** Applies a batch of Z-set weighted tuple mutations to the spine. */
  applyBatch(entries: readonly SpineEntry[]): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      for (const { tuple, weight } of entries) {
        if (weight === 0) {
          continue;
        }
        const key = valueKey(tuple);
        mergeWeight(this.memtable, key, tuple, weight);
        if (shouldFlushMemtable(this.memtable.size, this.memtableLimit)) {
          yield* this.flush();
        }
      }
    });
  }

  private buildRun(
    rows: Iterable<readonly [string, MemRow]>,
    keep: (weight: number) => boolean
  ): Effect.Effect<ProllyRoot | undefined, LogicError> {
    const entries = [] as ProllyEntry[];
    const kept = [] as (readonly [string, MemRow])[];
    for (const [key, row] of rows) {
      if (keep(row.weight)) {
        entries.push({ key, value: encodeRow(key, row.tuple, row.weight) });
        kept.push([key, row]);
      }
    }
    if (entries.length === 0) {
      return Effect.succeed(undefined);
    }
    const meta = buildRunMeta(kept);
    return Effect.map(
      buildProllyTree(entries, this.cache, this.prollyOptions),
      (root) => {
        this.runMeta.set(root.hash, meta);
        return root;
      }
    );
  }

  private mergeRunsInto(
    acc: Map<string, MemRow>,
    entriesOf: (
      run: ProllyRoot
    ) => Effect.Effect<readonly ProllyEntry[], LogicError>
  ): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      for (const run of this.runs) {
        yield* mergeEncodedEntries(yield* entriesOf(run), acc);
      }
    });
  }

  /** Flushes the in-memory memtable into an immutable sorted Prolly SST run. */
  flush(): Effect.Effect<ProllyRoot | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (this.memtable.size === 0) {
        return undefined;
      }
      const rows = [...this.memtable];
      this.memtable.clear();
      const root = yield* this.buildRun(rows, (w) => w !== 0);
      if (root === undefined) {
        return undefined;
      }
      this.runs = [root, ...this.runs];
      if (shouldCompactRuns(this.runs.length, this.compactionThreshold)) {
        yield* this.compact();
      }
      return root;
    });
  }

  /** Merges all flushed SST runs into a single sorted Prolly run, summing Z-set weights and discarding cancelled (`weight <= 0`) tombstones. */
  compact(): Effect.Effect<ProllyRoot | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (this.runs.length <= 1) {
        return this.runs[0];
      }
      const merged = new Map<string, MemRow>();
      yield* this.mergeRunsInto(merged, (run) =>
        readProllyEntries(run, this.cache)
      );
      this.indexRuns.clear();
      const compacted = yield* this.buildRun(merged, (w) => w > 0);
      this.runs = compacted === undefined ? [] : [compacted];
      return compacted;
    });
  }

  /** Computes the net Z-set weight of `tuple` in O(runs * log N) block reads. */
  weightOf(tuple: Tuple): Effect.Effect<number, LogicError> {
    const key = valueKey(tuple);
    return Effect.gen({ self: this }, function* () {
      let total = this.memtable.get(key)?.weight ?? 0;
      for (const run of this.runs) {
        const meta = this.runMeta.get(run.hash);
        if (meta !== undefined && !bloomMayContain(meta, key)) {
          continue;
        }
        const raw = yield* getProllyEntry(run, key, this.cache);
        if (raw !== undefined) {
          const decoded = yield* decodeRow(raw);
          total = zsetWeightStep(total, decoded.weight);
        }
      }
      return clampLiveWeight(total);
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
    return Effect.gen({ self: this }, function* () {
      const acc = new Map<string, MemRow>();
      for (const [key, row] of this.memtable) {
        acc.set(key, { tuple: row.tuple, weight: row.weight });
      }
      yield* this.mergeRunsInto(acc, (run) =>
        readProllyEntries(run, this.cache)
      );
      return entriesToLive(acc, options.limit);
    });
  }

  private ensureIndexRun(
    indexKey: string,
    positions: readonly number[],
    run: ProllyRoot
  ): Effect.Effect<ProllyRoot, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const byRun = getOrSet(this.indexRuns, indexKey, () => new Map());
      const existing = byRun.get(run.hash);
      if (existing !== undefined) {
        return existing;
      }
      const rawEntries = yield* readProllyEntries(run, this.cache);
      const indexed: ProllyEntry[] = [];
      for (const entry of rawEntries) {
        const decoded = yield* decodeRow(entry.value);
        const idxPrefix = projectKey(positions, decoded.tuple);
        indexed.push({
          key: `${idxPrefix}\u0000${decoded.key}`,
          value: entry.value,
        });
      }
      const idxRoot = yield* buildProllyTree(
        indexed,
        this.cache,
        this.prollyOptions
      );
      byRun.set(run.hash, idxRoot);
      return idxRoot;
    });
  }

  /** Paged index lookup matching tuples whose columns at `positions` equal `values`, reading only O(log N + K) Prolly blocks per run via prefix scan. */
  lookup(
    positions: readonly number[],
    values: readonly unknown[]
  ): Effect.Effect<readonly Tuple[], LogicError> {
    if (positions.length === 0) {
      return Effect.map(this.scan(), (entries) =>
        entries.map((entry) => entry.tuple)
      );
    }
    const indexKey = positions.join(",");
    const targetPrefix = valueKey(values);
    const scanPrefix = `${targetPrefix}\u0000`;
    return Effect.gen({ self: this }, function* () {
      const acc = new Map<string, MemRow>();
      for (const [key, row] of this.memtable) {
        if (projectKey(positions, row.tuple) === targetPrefix) {
          acc.set(key, { tuple: row.tuple, weight: row.weight });
        }
      }
      yield* this.mergeRunsInto(acc, (run) =>
        runMayMatchPositions(this.runMeta.get(run.hash), positions, values)
          ? Effect.flatMap(
              this.ensureIndexRun(indexKey, positions, run),
              (idxRun) =>
                scanProllyRange(idxRun, this.cache, { prefix: scanPrefix })
            )
          : Effect.succeed([])
      );
      return entriesToLive(acc).map((entry) => entry.tuple);
    });
  }

  /** Numeric range lookup over column `position` in `[min, max]`, skipping flushed runs whose column min/max zone map cannot overlap. */
  rangeLookup(
    position: number,
    min: number | undefined = undefined,
    max: number | undefined = undefined
  ): Effect.Effect<readonly Tuple[], LogicError> {
    const qMin = min ?? Number.NEGATIVE_INFINITY;
    const qMax = max ?? Number.POSITIVE_INFINITY;
    const colKey = `${position}`;
    return Effect.gen({ self: this }, function* () {
      const acc = new Map<string, MemRow>();
      for (const [key, row] of this.memtable) {
        const val = row.tuple[position];
        if (
          isNumber(val) &&
          zoneMayOverlap(toNearest(val), toNearest(val), qMin, qMax)
        ) {
          acc.set(key, { tuple: row.tuple, weight: row.weight });
        }
      }
      for (const run of this.runs) {
        const zm = (this.runMeta.get(run.hash)?.zoneMaps ?? {})[colKey];
        if (zm !== undefined && !zoneMayOverlap(zm.min, zm.max, qMin, qMax)) {
          continue;
        }
        const entries = yield* readProllyEntries(run, this.cache);
        for (const entry of entries) {
          const decoded = yield* decodeRow(entry.value);
          const val = decoded.tuple[position];
          if (
            isNumber(val) &&
            zoneMayOverlap(toNearest(val), toNearest(val), qMin, qMax)
          ) {
            mergeWeight(acc, decoded.key, decoded.tuple, decoded.weight);
          }
        }
      }
      return entriesToLive(acc).map((entry) => entry.tuple);
    });
  }

  /** Returns the aggregate numeric `[min, max]` zone bounds for column `position` across the memtable and all flushed SST runs, or `undefined` if no numeric bounds are available or any run lacks a zone map for `position`. */
  columnZoneBounds(position: number): SpineZoneMap | undefined {
    const colKey = `${position}`;
    let hasAny = false;
    let minVal = Number.POSITIVE_INFINITY;
    let maxVal = Number.NEGATIVE_INFINITY;
    for (const row of this.memtable.values()) {
      if (row.weight <= 0) {
        continue;
      }
      const val = row.tuple[position];
      if (!isNumber(val)) {
        return undefined;
      }
      const num = toNearest(val);
      if (!Number.isFinite(num)) {
        return undefined;
      }
      hasAny = true;
      minVal = Math.min(minVal, num);
      maxVal = Math.max(maxVal, num);
    }
    for (const run of this.runs) {
      const meta = this.runMeta.get(run.hash);
      const zm = meta === undefined ? undefined : meta.zoneMaps[colKey];
      if (zm === undefined) {
        return undefined;
      }
      hasAny = true;
      minVal = Math.min(minVal, zm.min);
      maxVal = Math.max(maxVal, zm.max);
    }
    return hasAny ? { max: maxVal, min: minVal } : undefined;
  }

  /** Restores an `LsmSpine` from a persisted `SpineManifest` in O(1) without reading tuples. */
  static loadManifest(
    manifest: SpineManifest,
    backing: BlockStore,
    options: SpineOptions = {}
  ): LsmSpine {
    const spine = new LsmSpine(backing, options);
    spine.runs = [...manifest.runs];
    if (manifest.runMeta !== undefined) {
      for (const [hash, meta] of Object.entries(manifest.runMeta)) {
        spine.runMeta.set(hash, meta);
      }
    }
    return spine;
  }

  /** Flushes any buffered memtable rows and returns a serializable `SpineManifest`. */
  saveManifest(): Effect.Effect<SpineManifest, LogicError> {
    return Effect.map(this.flush(), () => ({
      kind: "lion-spine-manifest" as const,
      runMeta: Object.fromEntries(this.runMeta),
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
