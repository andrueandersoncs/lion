/**
 * O(k log N) local cursor-based Prolly-tree mutations preserving bit-for-bit identical history-independent chunking.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import { compareKeys } from "@/logic/prolly-kernel";
import {
  assembleProllyRoot,
  type BlockStore,
  chunkProllyLevel,
  findChildIndex,
  isProllyBoundary,
  type ProllyEntry,
  type ProllyInternalNode,
  type ProllyLeafNode,
  type ProllyMutation,
  type ProllyOptions,
  type ProllyPointer,
  type ProllyRoot,
  putProllyNode,
  readProllyNode,
  resolveProllyBounds,
} from "@/logic/prolly-store";

interface CursorFrame {
  idx: number;
  readonly node: ProllyInternalNode;
}

interface EditSpan {
  readonly endPath: readonly number[] | undefined;
  readonly newPtrs: readonly ProllyPointer[];
  readonly startPath: readonly number[];
}

const comparePaths = (a: readonly number[], b: readonly number[]): number => {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const d = (a[i] as number) - (b[i] as number);
    if (d !== 0) {
      return d < 0 ? -1 : 1;
    }
  }
  return a.length - b.length;
};

const isZeroPath = (path: readonly number[]): boolean =>
  path.every((idx) => idx === 0);

const readInternal = (
  hash: string,
  store: BlockStore
): Effect.Effect<ProllyInternalNode, LogicError> =>
  Effect.map(readProllyNode(hash, store), (node) => node as ProllyInternalNode);

const readLeaf = (
  hash: string,
  store: BlockStore
): Effect.Effect<ProllyLeafNode, LogicError> =>
  Effect.map(readProllyNode(hash, store), (node) => node as ProllyLeafNode);

/** O(log N) lazy tree cursor navigating pointers at depth `depth` (`1 <= depth <= height - 1`). */
class TreeCursor {
  private frames: CursorFrame[] = [];

  private readonly rootHash: string;

  private readonly depth: number;

  private readonly store: BlockStore;

  constructor(rootHash: string, depth: number, store: BlockStore) {
    this.rootHash = rootHash;
    this.depth = depth;
    this.store = store;
  }

  path(): readonly number[] {
    return this.frames.map((f) => f.idx);
  }

  ptr(): ProllyPointer {
    const top = this.frames.at(-1) as CursorFrame;
    return top.node.children[top.idx] as ProllyPointer;
  }

  isLast(): boolean {
    for (const f of this.frames) {
      if (f.idx !== f.node.children.length - 1) {
        return false;
      }
    }
    return true;
  }

  seekKey(key: string): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const next: CursorFrame[] = [];
      let hash = this.rootHash;
      for (let d = 0; d < this.depth; d += 1) {
        const node = yield* readInternal(hash, this.store);
        const idx = Math.min(
          findChildIndex(node.children, key),
          node.children.length - 1
        );
        next.push({ idx, node });
        hash = (node.children[idx] as ProllyPointer).hash;
      }
      this.frames = next;
    });
  }

  seekPath(target: readonly number[]): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const next: CursorFrame[] = [];
      let hash = this.rootHash;
      for (let d = 0; d < this.depth; d += 1) {
        const node = yield* readInternal(hash, this.store);
        const idx = target[d] as number;
        next.push({ idx, node });
        hash = (node.children[idx] as ProllyPointer).hash;
      }
      this.frames = next;
    });
  }

  advance(): Effect.Effect<boolean, LogicError> {
    return Effect.gen({ self: this }, function* () {
      let d = this.frames.length - 1;
      while (d >= 0) {
        const frame = this.frames[d] as CursorFrame;
        if (frame.idx + 1 < frame.node.children.length) {
          frame.idx += 1;
          this.frames.length = d + 1;
          let hash = (frame.node.children[frame.idx] as ProllyPointer).hash;
          while (this.frames.length < this.depth) {
            const child = yield* readInternal(hash, this.store);
            this.frames.push({ idx: 0, node: child });
            hash = (child.children[0] as ProllyPointer).hash;
          }
          return true;
        }
        d -= 1;
      }
      return false;
    });
  }
}

const normalizeMutations = (
  mutations: readonly ProllyMutation[]
): readonly ProllyMutation[] => {
  const dedup = new Map<string, string | undefined>();
  for (const m of mutations) {
    dedup.set(m.key, m.value);
  }
  return [...dedup.entries()]
    .sort(([a], [b]) => compareKeys(a, b))
    .map(([key, value]) => ({ key, value }));
};

const mergeLeafBatch = (
  entries: readonly ProllyEntry[],
  batch: readonly ProllyMutation[]
): ProllyEntry[] => {
  if (batch.length === 0) {
    return [...entries];
  }
  const merged = new Map<string, string>();
  for (const e of entries) {
    merged.set(e.key, e.value);
  }
  for (const m of batch) {
    if (m.value === undefined) {
      merged.delete(m.key);
    } else {
      merged.set(m.key, m.value);
    }
  }
  return [...merged.entries()]
    .sort(([a], [b]) => compareKeys(a, b))
    .map(([key, value]) => ({ key, value }));
};

const flushLeafChunk = (
  chunk: ProllyEntry[],
  outPtrs: ProllyPointer[],
  store: BlockStore
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    const last = chunk.at(-1) as ProllyEntry;
    const hash = yield* putProllyNode(
      { entries: [...chunk], kind: "leaf" },
      store
    );
    outPtrs.push({ count: chunk.length, hash, maxKey: last.key });
    chunk.length = 0;
  });

const emitLeafEntries = (
  merged: readonly ProllyEntry[],
  wasLast: boolean,
  chunk: ProllyEntry[],
  outPtrs: ProllyPointer[],
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    for (let i = 0; i < merged.length; i += 1) {
      const entry = merged[i] as ProllyEntry;
      chunk.push(entry);
      const isEnd = wasLast && i === merged.length - 1;
      if (
        isEnd ||
        isProllyBoundary(entry.key, 0, chunk.length, minChunk, target)
      ) {
        yield* flushLeafChunk(chunk, outPtrs, store);
      }
    }
    if (wasLast && chunk.length > 0) {
      yield* flushLeafChunk(chunk, outPtrs, store);
    }
  });

const takeMutationsForLeaf = (
  muts: readonly ProllyMutation[],
  miStart: number,
  maxKey: string,
  wasLast: boolean
): { readonly batch: readonly ProllyMutation[]; readonly nextMi: number } => {
  const batch: ProllyMutation[] = [];
  let mi = miStart;
  while (
    mi < muts.length &&
    (wasLast || compareKeys((muts[mi] as ProllyMutation).key, maxKey) <= 0)
  ) {
    batch.push(muts[mi] as ProllyMutation);
    mi += 1;
  }
  return { batch, nextMi: mi };
};

const editLeafLevel = (
  root: ProllyRoot,
  muts: readonly ProllyMutation[],
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<readonly EditSpan[], LogicError> =>
  Effect.gen(function* () {
    const cursor = new TreeCursor(root.hash, root.height - 1, store);
    const spans: EditSpan[] = [];
    let mi = 0;
    while (mi < muts.length) {
      yield* cursor.seekKey((muts[mi] as ProllyMutation).key);
      const startPath = cursor.path();
      const chunk: ProllyEntry[] = [];
      const newPtrs: ProllyPointer[] = [];
      let endPath: readonly number[] | undefined;
      for (;;) {
        const leafPtr = cursor.ptr();
        const wasLast = cursor.isLast();
        const leaf = yield* readLeaf(leafPtr.hash, store);
        const taken = takeMutationsForLeaf(muts, mi, leafPtr.maxKey, wasLast);
        mi = taken.nextMi;
        const hasNext = yield* cursor.advance();
        endPath = hasNext ? cursor.path() : undefined;
        yield* emitLeafEntries(
          mergeLeafBatch(leaf.entries, taken.batch),
          wasLast,
          chunk,
          newPtrs,
          store,
          minChunk,
          target
        );
        if (wasLast) {
          endPath = undefined;
          break;
        }
        const nextMutInCursor =
          mi < muts.length &&
          compareKeys((muts[mi] as ProllyMutation).key, cursor.ptr().maxKey) <=
            0;
        if (chunk.length === 0 && !nextMutInCursor) {
          break;
        }
      }
      spans.push({ endPath, newPtrs, startPath });
    }
    return spans;
  });

const spliceNodeChildren = (
  nodePath: readonly number[],
  children: readonly ProllyPointer[],
  spans: readonly EditSpan[],
  siStart: number,
  parentDepth: number
): { readonly nextSi: number; readonly spliced: readonly ProllyPointer[] } => {
  const spliced: ProllyPointer[] = [];
  let si = siStart;
  let c = 0;
  if (si < spans.length) {
    const active = spans[si] as EditSpan;
    if (comparePaths(active.startPath.slice(0, parentDepth), nodePath) < 0) {
      if (
        active.endPath === undefined ||
        comparePaths(active.endPath.slice(0, parentDepth), nodePath) > 0
      ) {
        return { nextSi: si, spliced };
      }
      c = active.endPath[parentDepth] as number;
      si += 1;
    }
  }
  while (si < spans.length) {
    const sp = spans[si] as EditSpan;
    if (comparePaths(sp.startPath.slice(0, parentDepth), nodePath) !== 0) {
      break;
    }
    const startIdx = sp.startPath[parentDepth] as number;
    for (let i = c; i < startIdx; i += 1) {
      spliced.push(children[i] as ProllyPointer);
    }
    spliced.push(...sp.newPtrs);
    if (
      sp.endPath !== undefined &&
      comparePaths(sp.endPath.slice(0, parentDepth), nodePath) === 0
    ) {
      c = sp.endPath[parentDepth] as number;
      si += 1;
    } else {
      return { nextSi: si, spliced };
    }
  }
  for (let i = c; i < children.length; i += 1) {
    spliced.push(children[i] as ProllyPointer);
  }
  return { nextSi: si, spliced };
};

const flushInternalChunk = (
  chunk: ProllyPointer[],
  outPtrs: ProllyPointer[],
  store: BlockStore
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    const last = chunk.at(-1) as ProllyPointer;
    const count = chunk.reduce((acc, p) => acc + p.count, 0);
    const hash = yield* putProllyNode(
      { children: [...chunk], kind: "internal" },
      store
    );
    outPtrs.push({ count, hash, maxKey: last.maxKey });
    chunk.length = 0;
  });

const emitInternalChildren = (
  spliced: readonly ProllyPointer[],
  level: number,
  wasLast: boolean,
  chunk: ProllyPointer[],
  outPtrs: ProllyPointer[],
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    for (let i = 0; i < spliced.length; i += 1) {
      const ptr = spliced[i] as ProllyPointer;
      chunk.push(ptr);
      const isEnd = wasLast && i === spliced.length - 1;
      if (
        isEnd ||
        isProllyBoundary(ptr.maxKey, level, chunk.length, minChunk, target)
      ) {
        yield* flushInternalChunk(chunk, outPtrs, store);
      }
    }
    if (wasLast && chunk.length > 0) {
      yield* flushInternalChunk(chunk, outPtrs, store);
    }
  });

const editInternalLevel = (
  root: ProllyRoot,
  level: number,
  childSpans: readonly EditSpan[],
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<readonly EditSpan[], LogicError> =>
  Effect.gen(function* () {
    const parentDepth = root.height - 1 - level;
    const cursor = new TreeCursor(root.hash, parentDepth, store);
    const outSpans: EditSpan[] = [];
    let si = 0;
    while (si < childSpans.length) {
      yield* cursor.seekPath(
        (childSpans[si] as EditSpan).startPath.slice(0, parentDepth)
      );
      const startPath = cursor.path();
      const chunk: ProllyPointer[] = [];
      const newPtrs: ProllyPointer[] = [];
      let endPath: readonly number[] | undefined;
      for (;;) {
        const nodePath = cursor.path();
        const wasLast = cursor.isLast();
        const node = yield* readInternal(cursor.ptr().hash, store);
        const res = spliceNodeChildren(
          nodePath,
          node.children,
          childSpans,
          si,
          parentDepth
        );
        si = res.nextSi;
        const hasNext = yield* cursor.advance();
        endPath = hasNext ? cursor.path() : undefined;
        yield* emitInternalChildren(
          res.spliced,
          level,
          wasLast,
          chunk,
          newPtrs,
          store,
          minChunk,
          target
        );
        if (wasLast) {
          si = childSpans.length;
          endPath = undefined;
          break;
        }
        const spanContinues =
          si < childSpans.length &&
          comparePaths(
            (childSpans[si] as EditSpan).startPath.slice(0, parentDepth),
            cursor.path()
          ) <= 0;
        if (chunk.length === 0 && !spanContinues) {
          break;
        }
      }
      outSpans.push({ endPath, newPtrs, startPath });
    }
    return outSpans;
  });

const assembleFromLevel = (
  ptrs: readonly ProllyPointer[],
  startHeight: number,
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    if (ptrs.length === 0) {
      const hash = yield* putProllyNode({ entries: [], kind: "leaf" }, store);
      return { count: 0, hash, height: 1 };
    }
    let current: ProllyPointer[] = [...ptrs];
    let height = startHeight;
    while (height > 1 && current.length === 1) {
      const only = current[0] as ProllyPointer;
      const node = yield* readInternal(only.hash, store);
      if (node.children.length === 1) {
        current = [node.children[0] as ProllyPointer];
        height -= 1;
      } else {
        break;
      }
    }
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
    const top = current[0] as ProllyPointer;
    return { count: top.count, hash: top.hash, height };
  });

const buildFromEntries = (
  entries: readonly ProllyEntry[],
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    const leaves =
      entries.length === 0
        ? []
        : yield* chunkProllyLevel(
            entries,
            0,
            store,
            minChunk,
            target,
            (e) => e.key,
            () => 1,
            (chunk) => ({ entries: chunk, kind: "leaf" })
          );
    return yield* assembleProllyRoot(leaves, store, minChunk, target);
  });

/** True O(k log N) history-independent Prolly splice producing a bit-for-bit identical Merkle root to `buildProllyTree`. */
export const applyProllyMutationsLocal = (
  root: ProllyRoot,
  mutations: readonly ProllyMutation[],
  store: BlockStore,
  options: ProllyOptions = {}
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    const muts = normalizeMutations(mutations);
    if (muts.length === 0) {
      return root;
    }
    const { minChunk, target } = resolveProllyBounds(options);
    if (root.count === 0) {
      const entries = muts
        .filter(
          (m): m is { key: string; value: string } => m.value !== undefined
        )
        .map(({ key, value }) => ({ key, value }));
      return yield* buildFromEntries(entries, store, minChunk, target);
    }
    if (root.height === 1) {
      const leaf = yield* readLeaf(root.hash, store);
      return yield* buildFromEntries(
        mergeLeafBatch(leaf.entries, muts),
        store,
        minChunk,
        target
      );
    }
    let spans = yield* editLeafLevel(root, muts, store, minChunk, target);
    for (let level = 1; level < root.height; level += 1) {
      if (
        spans.length === 1 &&
        isZeroPath((spans[0] as EditSpan).startPath) &&
        (spans[0] as EditSpan).endPath === undefined &&
        (spans[0] as EditSpan).newPtrs.length <= 1
      ) {
        return yield* assembleFromLevel(
          (spans[0] as EditSpan).newPtrs,
          level,
          store,
          minChunk,
          target
        );
      }
      if (level === root.height - 1) {
        const oldRoot = yield* readInternal(root.hash, store);
        const { spliced } = spliceNodeChildren(
          [],
          oldRoot.children,
          spans,
          0,
          0
        );
        return yield* assembleFromLevel(
          spliced,
          level,
          store,
          minChunk,
          target
        );
      }
      spans = yield* editInternalLevel(
        root,
        level,
        spans,
        store,
        minChunk,
        target
      );
    }
    return root;
  });
