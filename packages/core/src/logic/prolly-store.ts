/**
 * Core Prolly B-tree types, canonical SHA-256 hashing, binary-search child lookup, and chunking primitives.
 */

import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import {
  clampChunkBounds,
  compareKeys,
  DEFAULT_MIN_CHUNK,
  DEFAULT_TARGET_CHUNK,
  HASH_BASE,
  HASH_MOD,
  shouldSplitChunk,
} from "@/logic/prolly-kernel";
import { sha256Utf8 } from "@/modules/lib/encoding";

export interface ProllyEntry {
  readonly key: string;
  readonly value: string;
}

export interface ProllyLeafNode {
  readonly entries: readonly ProllyEntry[];
  readonly kind: "leaf";
}

export interface ProllyPointer {
  readonly count: number;
  readonly hash: string;
  readonly maxKey: string;
}

export interface ProllyInternalNode {
  readonly children: readonly ProllyPointer[];
  readonly kind: "internal";
}

export interface ProllyRoot {
  readonly count: number;
  readonly hash: string;
  readonly height: number;
}

export interface ProllyMutation {
  readonly key: string;
  /** `undefined` deletes the key; any string inserts or updates it. */
  readonly value: string | undefined;
}

export interface ProllyDiffEntry {
  readonly after: string;
  readonly before: string;
  readonly key: string;
}

export interface ProllyDiff {
  readonly added: readonly ProllyEntry[];
  readonly removed: readonly ProllyEntry[];
  readonly updated: readonly ProllyDiffEntry[];
}

export interface ProllyOptions {
  /** Minimum entries before a probabilistic chunk split can trigger. */
  readonly minChunkEntries?: number;
  /** Target average entries per chunk (default 32). */
  readonly targetChunkEntries?: number;
}

export interface BlockStore {
  readonly get: (
    hash: string
  ) => Effect.Effect<ProllyNode | undefined, LogicError>;
  readonly has: (hash: string) => Effect.Effect<boolean, LogicError>;
  readonly put: (
    hash: string,
    node: ProllyNode
  ) => Effect.Effect<void, LogicError>;
}

export interface ProllyRangeOptions {
  /** Exclusive upper bound on keys. */
  readonly endKey?: string;
  /** Maximum number of entries to return. */
  readonly limit?: number;
  /** Convenience prefix filter (equivalent to `[prefix, prefix + "\uffff")`). */
  readonly prefix?: string;
  /** When true, scans matching entries in descending key order. */
  readonly reverse?: boolean;
  /** Inclusive lower bound on keys. */
  readonly startKey?: string;
}

export interface ProllySyncResult {
  readonly diff: ProllyDiff;
  readonly fetchedBlocks: number;
  readonly roundTrips: number;
}

export interface ExtractedProllyFacts {
  readonly facts: readonly (readonly unknown[])[];
  readonly skippedRelations: readonly string[];
}

export type ProllyNode = ProllyLeafNode | ProllyInternalNode;

export type ProllyBlockFetcher = (
  hashes: readonly string[]
) => Effect.Effect<Readonly<Record<string, ProllyNode>>, LogicError>;

export const prollyOpError = (op: string, detail: string): LogicError =>
  new LogicError({ message: `Cannot ${op} Prolly data: ${detail}.` });

const missingBlockError = (hash: string): LogicError =>
  prollyOpError("read", `missing ${hash}`);

const hashKeyAtLevel = (key: string, level: number): number => {
  let hash = (level * 131 + 17) % HASH_MOD;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * HASH_BASE + key.charCodeAt(i) + 1) % HASH_MOD;
  }
  return hash;
};

/** Key-only content-defined chunk boundary predicate for history-independent chunking. */
export const isProllyBoundary = (
  key: string,
  level: number,
  chunkLen: number,
  minChunk: number,
  target: number
): boolean =>
  shouldSplitChunk(chunkLen, minChunk, target, hashKeyAtLevel(key, level));

const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Runtime structural guard ensuring untrusted JSON conforms to `ProllyNode` before hashing or traversal. */
export const isValidProllyNodeShape = (node: unknown): node is ProllyNode => {
  if (!isPlainRecord(node)) {
    return false;
  }
  if (node.kind === "leaf") {
    return (
      Array.isArray(node.entries) &&
      node.entries.every(
        (e) =>
          isPlainRecord(e) &&
          typeof e.key === "string" &&
          typeof e.value === "string"
      )
    );
  }
  if (node.kind === "internal") {
    return (
      Array.isArray(node.children) &&
      node.children.every(
        (c) =>
          isPlainRecord(c) &&
          typeof c.hash === "string" &&
          typeof c.maxKey === "string" &&
          typeof c.count === "number" &&
          Number.isFinite(c.count)
      )
    );
  }
  return false;
};

/** Computes the canonical SHA-256 content hash of a Prolly tree node independent of JSON object property insertion order. */
export const hashProllyNode = (node: ProllyNode): string =>
  sha256Utf8(
    node.kind === "leaf"
      ? JSON.stringify({
          entries: node.entries.map((e) => ({ key: e.key, value: e.value })),
          kind: "leaf",
        })
      : JSON.stringify({
          children: node.children.map((c) => ({
            count: c.count,
            hash: c.hash,
            maxKey: c.maxKey,
          })),
          kind: "internal",
        })
  );

export const putProllyNode = (
  node: ProllyNode,
  store: BlockStore
): Effect.Effect<string, LogicError> =>
  Effect.gen(function* () {
    const hash = hashProllyNode(node);
    if (!(yield* store.has(hash))) {
      yield* store.put(hash, node);
    }
    return hash;
  });

export const readProllyNode = (
  hash: string,
  store: BlockStore
): Effect.Effect<ProllyNode, LogicError> =>
  Effect.gen(function* () {
    const node = yield* store.get(hash);
    if (node === undefined) {
      return yield* Effect.fail(missingBlockError(hash));
    }
    return node;
  });

/** Verifies a Prolly block's SHA-256 content hash against its expected digest, failing closed on missing, malformed, or tampered blocks. */
export const verifyProllyBlock = (
  hash: string,
  node: ProllyNode | undefined
): Effect.Effect<ProllyNode, LogicError> => {
  if (node === undefined) {
    return Effect.fail(missingBlockError(hash));
  }
  if (!isValidProllyNodeShape(node) || hashProllyNode(node) !== hash) {
    return Effect.fail(prollyOpError("verify", `corrupt block ${hash}`));
  }
  return Effect.succeed(node);
};

export const resolveProllyBounds = (options: ProllyOptions) =>
  clampChunkBounds(
    options.targetChunkEntries ?? DEFAULT_TARGET_CHUNK,
    options.minChunkEntries ?? DEFAULT_MIN_CHUNK
  );

/** Binary-searches the first child pointer with `compareKeys(key, ptr.maxKey) <= 0`. */
export const findChildIndex = (
  children: readonly ProllyPointer[],
  key: string
): number => {
  let lo = 0;
  let hi = children.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compareKeys(key, (children[mid] as ProllyPointer).maxKey) <= 0) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return lo;
};

export const isKeyBelowRange = (
  key: string,
  options: ProllyRangeOptions
): boolean =>
  (options.startKey !== undefined && compareKeys(key, options.startKey) < 0) ||
  (options.prefix !== undefined &&
    !key.startsWith(options.prefix) &&
    compareKeys(key, options.prefix) < 0);

export const isKeyPastRange = (
  key: string,
  options: ProllyRangeOptions
): boolean =>
  (options.endKey !== undefined && compareKeys(key, options.endKey) >= 0) ||
  (options.prefix !== undefined &&
    !key.startsWith(options.prefix) &&
    compareKeys(key, options.prefix) > 0);

export const chunkProllyLevel = <T>(
  items: readonly T[],
  level: number,
  store: BlockStore,
  minChunk: number,
  target: number,
  keyOf: (item: T) => string,
  countOf: (item: T) => number,
  toNode: (chunk: T[]) => ProllyNode
): Effect.Effect<ProllyPointer[], LogicError> =>
  Effect.gen(function* () {
    const out: ProllyPointer[] = [];
    let chunk: T[] = [];
    let count = 0;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item === undefined) {
        continue;
      }
      chunk.push(item);
      count += countOf(item);
      const maxKey = keyOf(item);
      if (
        i === items.length - 1 ||
        isProllyBoundary(maxKey, level, chunk.length, minChunk, target)
      ) {
        const hash = yield* putProllyNode(toNode(chunk), store);
        out.push({ count, hash, maxKey });
        chunk = [];
        count = 0;
      }
    }
    return out;
  });

export const assembleProllyRoot = (
  leaves: readonly ProllyPointer[],
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    if (leaves.length === 0) {
      const hash = yield* putProllyNode({ entries: [], kind: "leaf" }, store);
      return { count: 0, hash, height: 1 };
    }
    let current: ProllyPointer[] = [...leaves];
    let height = 1;
    while (current.length > 1) {
      current = yield* chunkProllyLevel(
        current,
        height,
        store,
        minChunk,
        target,
        (ptr) => ptr.maxKey,
        (ptr) => ptr.count,
        (children) => ({ children, kind: "internal" })
      );
      height += 1;
    }
    const top = current[0];
    return { count: top?.count ?? 0, hash: top?.hash ?? "", height };
  });
