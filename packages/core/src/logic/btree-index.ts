/**
 * Chunked B-tree ordered column index (`SortedColumnIndex`) with O(log N) incremental insert/delete, O(log N) exact range counting, and slot-ordered or value-ordered forward/reverse range scans.
 */

import {
  clampRangeEnd,
  clampRangeStart,
  shouldUseKeyedRange,
} from "@/logic/range-index-kernel";
import { compareValues, lowerBound, sameValue } from "@/logic/terms";
import { isNumber } from "@/numbers/exact";

export interface RangeBounds {
  readonly hasLower: boolean;
  readonly hasUpper: boolean;
  readonly kind: "number" | "string";
  readonly lower: unknown;
  readonly lowerInclusive: boolean;
  readonly position: number;
  readonly upper: unknown;
  readonly upperInclusive: boolean;
}

interface SortedEntry {
  readonly key: string;
  readonly slot: number;
  readonly tuple: readonly unknown[];
  readonly value: unknown;
}

const LEAF_TARGET = 64;
const LEAF_MAX = 128;

const compareEntries = (a: SortedEntry, b: SortedEntry): number => {
  const cmp = compareValues(a.value, b.value);
  if (cmp !== 0) {
    return cmp;
  }
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
};

const tupleMatchesBound = (
  tuple: readonly unknown[],
  positions: readonly number[],
  values: readonly unknown[]
): boolean => {
  for (let i = 0; i < positions.length; i += 1) {
    if (!sameValue(tuple[positions[i] as number], values[i])) {
      return false;
    }
  }
  return true;
};

const finalizeMatchedEntries = (
  matched: SortedEntry[]
): readonly (readonly unknown[])[] => {
  if (matched.length > 1) {
    matched.sort((a, b) => a.slot - b.slot);
  }
  return matched.map((e) => e.tuple);
};

interface LeafCursor {
  readonly item: number;
  readonly leaf: number;
  readonly rank: number;
}

/** Chunked B-tree ordered column index with O(log N) point updates, O(log N) range counts, and O(log N + K) forward/reverse range scans. */
export class SortedColumnIndex {
  private readonly leaves: SortedEntry[][] = [];

  private readonly maxEntries: SortedEntry[] = [];

  private totalSize = 0;

  private nonNumbers = 0;

  private nonStrings = 0;

  private readonly position: number;

  constructor(
    position: number,
    initial: Iterable<readonly [string, readonly unknown[], number]>
  ) {
    this.position = position;
    const flat: SortedEntry[] = [];
    for (const [key, tuple, slot] of initial) {
      const value = tuple[position];
      if (!isNumber(value)) {
        this.nonNumbers += 1;
      }
      if (typeof value !== "string") {
        this.nonStrings += 1;
      }
      flat.push({ key, slot, tuple, value });
    }
    flat.sort(compareEntries);
    this.totalSize = flat.length;
    for (let i = 0; i < flat.length; i += LEAF_TARGET) {
      const chunk = flat.slice(i, i + LEAF_TARGET);
      this.leaves.push(chunk);
      this.maxEntries.push(chunk.at(-1) as SortedEntry);
    }
  }

  get size(): number {
    return this.totalSize;
  }

  isHomogeneous(kind: "number" | "string"): boolean {
    return kind === "number" ? this.nonNumbers === 0 : this.nonStrings === 0;
  }

  private findLeafForEntry(entry: SortedEntry): number {
    if (this.leaves.length <= 1) {
      return 0;
    }
    const idx = lowerBound(
      this.maxEntries,
      (maxEntry) => compareEntries(maxEntry, entry) < 0
    );
    return Math.min(idx, this.leaves.length - 1);
  }

  add(key: string, tuple: readonly unknown[], slot: number): void {
    const value = tuple[this.position];
    if (!isNumber(value)) {
      this.nonNumbers += 1;
    }
    if (typeof value !== "string") {
      this.nonStrings += 1;
    }
    const entry: SortedEntry = { key, slot, tuple, value };
    this.totalSize += 1;
    if (this.leaves.length === 0) {
      this.leaves.push([entry]);
      this.maxEntries.push(entry);
      return;
    }
    const li = this.findLeafForEntry(entry);
    const leaf = this.leaves[li] as SortedEntry[];
    const at = lowerBound(leaf, (other) => compareEntries(other, entry) < 0);
    leaf.splice(at, 0, entry);
    this.maxEntries[li] = leaf.at(-1) as SortedEntry;
    if (leaf.length > LEAF_MAX) {
      const mid = leaf.length >>> 1;
      const right = leaf.splice(mid);
      this.maxEntries[li] = leaf.at(-1) as SortedEntry;
      this.leaves.splice(li + 1, 0, right);
      this.maxEntries.splice(li + 1, 0, right.at(-1) as SortedEntry);
    }
  }

  remove(key: string, tuple: readonly unknown[], slot: number): void {
    if (this.leaves.length === 0) {
      return;
    }
    const value = tuple[this.position];
    const entry: SortedEntry = { key, slot, tuple, value };
    const li = this.findLeafForEntry(entry);
    const leaf = this.leaves[li] as SortedEntry[];
    const at = lowerBound(leaf, (other) => compareEntries(other, entry) < 0);
    if (at >= leaf.length || (leaf[at] as SortedEntry).key !== key) {
      return;
    }
    leaf.splice(at, 1);
    this.totalSize -= 1;
    if (!isNumber(value)) {
      this.nonNumbers -= 1;
    }
    if (typeof value !== "string") {
      this.nonStrings -= 1;
    }
    if (leaf.length === 0) {
      this.leaves.splice(li, 1);
      this.maxEntries.splice(li, 1);
    } else {
      this.maxEntries[li] = leaf.at(-1) as SortedEntry;
    }
  }

  private findValuePos(target: unknown, strict: boolean): LeafCursor {
    const numLeaves = this.leaves.length;
    if (numLeaves === 0) {
      return { item: 0, leaf: 0, rank: 0 };
    }
    const li = lowerBound(this.maxEntries, (maxEntry) => {
      const cmp = compareValues(maxEntry.value, target);
      return strict ? cmp <= 0 : cmp < 0;
    });
    let rank = 0;
    for (let i = 0; i < li; i += 1) {
      rank += (this.leaves[i] as SortedEntry[]).length;
    }
    if (li >= numLeaves) {
      return { item: 0, leaf: numLeaves, rank: this.totalSize };
    }
    const leaf = this.leaves[li] as SortedEntry[];
    const item = lowerBound(leaf, (entry) => {
      const cmp = compareValues(entry.value, target);
      return strict ? cmp <= 0 : cmp < 0;
    });
    return { item, leaf: li, rank: rank + item };
  }

  private resolveSpan(bounds: RangeBounds): {
    readonly end: LeafCursor;
    readonly span: number;
    readonly start: LeafCursor;
  } {
    const start = bounds.hasLower
      ? this.findValuePos(bounds.lower, !bounds.lowerInclusive)
      : { item: 0, leaf: 0, rank: 0 };
    const end = bounds.hasUpper
      ? this.findValuePos(bounds.upper, bounds.upperInclusive)
      : { item: 0, leaf: this.leaves.length, rank: this.totalSize };
    const clampedStart = clampRangeStart(start.rank, this.totalSize);
    const clampedEnd = clampRangeEnd(clampedStart, end.rank, this.totalSize);
    return { end, span: clampedEnd - clampedStart, start };
  }

  /** Returns exact count of entries matching `bounds`, or `undefined` when the column is not homogeneous for `bounds.kind`. */
  countRange(bounds: RangeBounds): number | undefined {
    if (!this.isHomogeneous(bounds.kind)) {
      return undefined;
    }
    return this.resolveSpan(bounds).span;
  }

  private collectRange(
    start: LeafCursor,
    span: number,
    boundPositions?: readonly number[],
    boundValues?: readonly unknown[]
  ): SortedEntry[] {
    const out: SortedEntry[] = [];
    const hasFilter =
      boundPositions !== undefined &&
      boundValues !== undefined &&
      boundPositions.length > 0;
    let remaining = span;
    let li = start.leaf;
    let idx = start.item;
    while (remaining > 0 && li < this.leaves.length) {
      const leaf = this.leaves[li] as SortedEntry[];
      const takeEnd = Math.min(leaf.length, idx + remaining);
      for (let i = idx; i < takeEnd; i += 1) {
        const entry = leaf[i] as SortedEntry;
        if (
          !hasFilter ||
          tupleMatchesBound(entry.tuple, boundPositions, boundValues)
        ) {
          out.push(entry);
        }
      }
      remaining -= takeEnd - idx;
      li += 1;
      idx = 0;
    }
    return out;
  }

  private collectDescending(
    endLeaf: number,
    endItem: number,
    count: number
  ): (readonly unknown[])[] {
    const out: (readonly unknown[])[] = [];
    let remaining = count;
    let li = endItem <= 0 ? endLeaf - 1 : endLeaf;
    let idx =
      endItem <= 0
        ? li >= 0
          ? (this.leaves[li] as SortedEntry[]).length - 1
          : -1
        : endItem - 1;
    while (remaining > 0 && li >= 0) {
      const leaf = this.leaves[li] as SortedEntry[];
      while (remaining > 0 && idx >= 0) {
        out.push((leaf[idx] as SortedEntry).tuple);
        idx -= 1;
        remaining -= 1;
      }
      li -= 1;
      idx = li >= 0 ? (this.leaves[li] as SortedEntry[]).length - 1 : -1;
    }
    return out;
  }

  /** Scans tuples in sorted value order (ascending or descending) up to `limit`, without slot-reordering overhead. */
  scanOrdered(
    bounds: RangeBounds | undefined,
    descending = false,
    limit?: number
  ): readonly (readonly unknown[])[] | undefined {
    if (bounds !== undefined && !this.isHomogeneous(bounds.kind)) {
      return undefined;
    }
    const maxOut = limit ?? this.totalSize;
    if (maxOut <= 0 || this.totalSize === 0) {
      return [];
    }
    const resolved =
      bounds === undefined
        ? {
            end: { item: 0, leaf: this.leaves.length, rank: this.totalSize },
            span: this.totalSize,
            start: { item: 0, leaf: 0, rank: 0 },
          }
        : this.resolveSpan(bounds);
    const take = Math.min(resolved.span, maxOut);
    if (take <= 0) {
      return [];
    }
    return descending
      ? this.collectDescending(resolved.end.leaf, resolved.end.item, take)
      : this.collectRange(resolved.start, take).map((e) => e.tuple);
  }

  lookupRange(
    bounds: RangeBounds,
    boundPositions?: readonly number[],
    boundValues?: readonly unknown[],
    maxCount?: number
  ): readonly (readonly unknown[])[] | undefined {
    if (!this.isHomogeneous(bounds.kind)) {
      return undefined;
    }
    const { span, start } = this.resolveSpan(bounds);
    if (span === 0) {
      return [];
    }
    const hasBound =
      boundPositions !== undefined &&
      boundValues !== undefined &&
      boundPositions.length > 0;
    if (hasBound) {
      if (maxCount !== undefined && !shouldUseKeyedRange(span, maxCount)) {
        return undefined;
      }
      return finalizeMatchedEntries(
        this.collectRange(start, span, boundPositions, boundValues)
      );
    }
    if (span * 2 > this.totalSize) {
      return undefined;
    }
    return finalizeMatchedEntries(this.collectRange(start, span));
  }
}
