/**
 * O(log N) Prolly range counting and BFS level-by-level parallel warming.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import { CachedBlockStore } from "@/logic/prolly-cache";
import {
  clampWarmBudget,
  isChildFullyInRange,
  shouldWarmDepth,
} from "@/logic/prolly-kernel";
import {
  type BlockStore,
  findChildIndex,
  isKeyBelowRange,
  isKeyPastRange,
  type ProllyEntry,
  type ProllyInternalNode,
  type ProllyPointer,
  type ProllyRangeOptions,
  type ProllyRoot,
  readProllyNode,
} from "@/logic/prolly-store";

export interface ProllyWarmOptions {
  /** Maximum blocks to fetch (clamped to <= 80% of cache size when `store` is a `CachedBlockStore`). */
  readonly budget?: number;
  /** `"interior"` (default — skips leaves), `"with-leaves"`, or explicit level count from root. */
  readonly depth?: "interior" | "with-leaves" | number;
  /** Maximum concurrent block fetches per BFS wave (default 8). */
  readonly width?: number;
}

export interface ProllyWarmReport {
  readonly elapsedMs: number;
  readonly exhaustedBudget: boolean;
  readonly fetched: number;
  readonly levelsWarmed: number;
  readonly skippedCached: number;
}

interface WarmFrontierItem {
  readonly hash: string;
  readonly levelFromRoot: number;
  readonly treeHeight: number;
}

const countLeafRange = (
  entries: readonly ProllyEntry[],
  options: ProllyRangeOptions
): number => {
  let total = 0;
  for (const e of entries) {
    if (isKeyBelowRange(e.key, options)) {
      continue;
    }
    if (isKeyPastRange(e.key, options)) {
      break;
    }
    total += 1;
  }
  return total;
};

const countSubtreeRange = (
  hash: string,
  store: BlockStore,
  options: ProllyRangeOptions,
  hasLower: boolean,
  hasUpper: boolean,
  parentMinGeLower: boolean
): Effect.Effect<number, LogicError> =>
  Effect.gen(function* () {
    const node = yield* readProllyNode(hash, store);
    if (node.kind === "leaf") {
      return countLeafRange(node.entries, options);
    }
    let total = 0;
    const lowerKey = options.startKey ?? options.prefix;
    const startIdx =
      lowerKey === undefined ? 0 : findChildIndex(node.children, lowerKey);
    for (let i = startIdx; i < node.children.length; i += 1) {
      const child = node.children[i] as ProllyPointer;
      if (isKeyBelowRange(child.maxKey, options)) {
        continue;
      }
      const prevMax =
        i > 0 ? (node.children[i - 1] as ProllyPointer).maxKey : undefined;
      const childMinGeLower =
        prevMax === undefined
          ? parentMinGeLower
          : !isKeyBelowRange(prevMax, options);
      const childMaxLtUpper = !isKeyPastRange(child.maxKey, options);
      if (
        isChildFullyInRange(
          hasLower,
          childMinGeLower,
          hasUpper,
          childMaxLtUpper
        )
      ) {
        total += child.count;
      } else {
        total += yield* countSubtreeRange(
          child.hash,
          store,
          options,
          hasLower,
          hasUpper,
          childMinGeLower
        );
      }
      if (!childMaxLtUpper) {
        break;
      }
    }
    return total;
  });

/** Counts entries matching `[startKey, endKey)` or `prefix` in O(log N) blocks by summing `ProllyPointer.count` on fully-enclosed subtrees without reading them. */
export const countProllyRange = (
  root: ProllyRoot,
  store: BlockStore,
  options?: ProllyRangeOptions
): Effect.Effect<number, LogicError> => {
  if (
    options === undefined ||
    (options.startKey === undefined &&
      options.endKey === undefined &&
      options.prefix === undefined)
  ) {
    return Effect.succeed(root.count);
  }
  const hasLower =
    options.startKey !== undefined || options.prefix !== undefined;
  const hasUpper = options.endKey !== undefined || options.prefix !== undefined;
  return countSubtreeRange(
    root.hash,
    store,
    options,
    hasLower,
    hasUpper,
    false
  );
};

const resolveWarmBudget = (
  store: BlockStore,
  rawBudget: number | undefined
): number => {
  const defaultBudget =
    store instanceof CachedBlockStore ? store.stats().maxBlocks : 1024;
  const requested = rawBudget ?? defaultBudget;
  return store instanceof CachedBlockStore
    ? clampWarmBudget(requested, store.stats().maxBlocks)
    : Math.max(0, requested);
};

const enqueueWarmChildren = (
  item: WarmFrontierItem,
  node: ProllyInternalNode,
  includeLeaves: boolean,
  maxLevels: number,
  seen: Set<string>,
  nextFrontier: WarmFrontierItem[]
): void => {
  const nextLvl = item.levelFromRoot + 1;
  if (!shouldWarmDepth(nextLvl, item.treeHeight, includeLeaves, maxLevels)) {
    return;
  }
  for (const child of node.children) {
    if (!seen.has(child.hash)) {
      seen.add(child.hash);
      nextFrontier.push({
        hash: child.hash,
        levelFromRoot: nextLvl,
        treeHeight: item.treeHeight,
      });
    }
  }
};

/** BFS level-by-level parallel warming across one or more Prolly roots with bounded concurrency, cache-budget clamping (<= 80%), and round-robin fairness. */
export const warmProllyRoots = (
  roots: readonly ProllyRoot[],
  store: BlockStore,
  options: ProllyWarmOptions = {}
): Effect.Effect<ProllyWarmReport, LogicError> =>
  Effect.gen(function* () {
    const started = performance.now();
    const budget = resolveWarmBudget(store, options.budget);
    const width = Math.max(1, options.width ?? 8);
    const depthOpt = options.depth ?? "interior";
    const includeLeaves =
      depthOpt === "with-leaves" || typeof depthOpt === "number";
    const maxLevels = typeof depthOpt === "number" ? Math.max(0, depthOpt) : 64;
    const seen = new Set<string>();
    let frontier: WarmFrontierItem[] = [];
    for (const root of roots) {
      if (
        shouldWarmDepth(0, root.height, includeLeaves, maxLevels) &&
        !seen.has(root.hash)
      ) {
        seen.add(root.hash);
        frontier.push({
          hash: root.hash,
          levelFromRoot: 0,
          treeHeight: root.height,
        });
      }
    }
    let fetched = 0;
    let skippedCached = 0;
    let levelsWarmed = 0;
    let exhaustedBudget = false;
    while (frontier.length > 0) {
      if (fetched >= budget) {
        exhaustedBudget = true;
        break;
      }
      const allowed = frontier.slice(0, Math.max(0, budget - fetched));
      if (allowed.length < frontier.length) {
        exhaustedBudget = true;
      }
      const loaded = yield* Effect.forEach(
        allowed,
        (item) => Effect.map(store.get(item.hash), (node) => ({ item, node })),
        { concurrency: width }
      );
      levelsWarmed += 1;
      const nextFrontier: WarmFrontierItem[] = [];
      for (const { item, node } of loaded) {
        if (node === undefined) {
          skippedCached += 1;
          continue;
        }
        fetched += 1;
        if (node.kind === "internal") {
          enqueueWarmChildren(
            item,
            node,
            includeLeaves,
            maxLevels,
            seen,
            nextFrontier
          );
        }
      }
      frontier = nextFrontier;
    }
    return {
      elapsedMs: Math.max(0, performance.now() - started),
      exhaustedBudget,
      fetched,
      levelsWarmed,
      skippedCached,
    };
  });

/** Convenience single-root BFS Prolly warmer delegating to `warmProllyRoots`. */
export const warmProllyTree = (
  root: ProllyRoot,
  store: BlockStore,
  options: ProllyWarmOptions = {}
): Effect.Effect<ProllyWarmReport, LogicError> =>
  warmProllyRoots([root], store, options);
