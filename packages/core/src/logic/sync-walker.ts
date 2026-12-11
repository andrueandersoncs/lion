/**
 * Ordered Distributed Index Space (DIS) commit-DAG walker, O(delta) general replica synchronization, and epoch-fenced reconnect controller.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import { dbApiError } from "@/logic/datomic";
import type { DistributedStore } from "@/logic/distributed";
import {
  isCommitPublishOrdered,
  isSyncEpochCurrent,
} from "@/logic/distributed-kernel";
import {
  type CommitRecord,
  verifyCommitRecordHash,
} from "@/logic/distributed-types";
import {
  type BlockStore,
  type ProllyNode,
  type ProllyRoot,
  verifyProllyBlock,
} from "@/logic/prolly";

export interface OrderedBlockEntry {
  readonly hash: string;
  readonly node: ProllyNode;
}

/** Ordered DIS transfer bundle satisfying values-before-pointer: leaves before internals, all blocks before commits, parent commits before child commits. */
export interface DisWalkBundle {
  readonly blocks: readonly OrderedBlockEntry[];
  readonly commits: readonly CommitRecord[];
  readonly headCommitId: string;
  readonly skippedBlockCount: number;
  readonly skippedCommitCount: number;
}

export interface DisSyncReport {
  readonly branch: string;
  readonly headCommitId: string;
  readonly transferredBlocks: number;
  readonly transferredCommits: number;
}

export interface SyncCommitEvent {
  readonly branch: string;
  readonly commitId: string;
  readonly epoch: number;
  readonly requestId?: string;
}

const walkTreePostOrder = (
  hash: string,
  store: BlockStore,
  haveBlocks: ReadonlySet<string>,
  visited: Set<string>,
  out: OrderedBlockEntry[],
  stats: { skippedBlocks: number }
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (visited.has(hash)) {
      return;
    }
    visited.add(hash);
    if (haveBlocks.has(hash)) {
      stats.skippedBlocks += 1;
      return;
    }
    const raw = yield* store.get(hash);
    const node = yield* verifyProllyBlock(hash, raw);
    if (node.kind === "internal") {
      for (const child of node.children) {
        yield* walkTreePostOrder(
          child.hash,
          store,
          haveBlocks,
          visited,
          out,
          stats
        );
      }
    }
    // Emit leaves first, internal nodes after all their children.
    out.push({ hash, node });
  });

const walkCommitPostOrder = (
  store: DistributedStore,
  cid: string,
  haveCommits: ReadonlySet<string>,
  haveBlocks: ReadonlySet<string>,
  visitedCommits: Set<string>,
  visitedBlocks: Set<string>,
  blocksOut: OrderedBlockEntry[],
  commitsOut: CommitRecord[],
  stats: { skippedBlocks: number; skippedCommits: number },
  includeAncestors: boolean
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (visitedCommits.has(cid)) {
      return;
    }
    visitedCommits.add(cid);
    if (haveCommits.has(cid)) {
      stats.skippedCommits += 1;
      return;
    }
    const commit = yield* store.getCommit(cid);
    if (includeAncestors) {
      for (const pid of commit.parents) {
        yield* walkCommitPostOrder(
          store,
          pid,
          haveCommits,
          haveBlocks,
          visitedCommits,
          visitedBlocks,
          blocksOut,
          commitsOut,
          stats,
          true
        );
      }
    }
    const roots: ProllyRoot[] = [
      commit.structureRoot,
      ...Object.values(commit.relationRoots),
    ];
    for (const root of roots) {
      yield* walkTreePostOrder(
        root.hash,
        store.blockStore,
        haveBlocks,
        visitedBlocks,
        blocksOut,
        stats
      );
    }
    commitsOut.push(commit);
  });

/** Walks all reachable Prolly blocks and commits from `branchOrCommitId` in strict values-before-pointer order, skipping anything already present in `haveCommits`/`haveBlocks`. */
export const walkCommitReachable = (
  store: DistributedStore,
  branchOrCommitId: string,
  options: {
    readonly haveBlocks?: ReadonlySet<string>;
    readonly haveCommits?: ReadonlySet<string>;
    readonly includeAncestors?: boolean;
  } = {}
): Effect.Effect<DisWalkBundle, LogicError> =>
  Effect.gen(function* () {
    const head = yield* store.resolveRef(branchOrCommitId);
    const haveCommits = options.haveCommits ?? new Set<string>();
    const haveBlocks = options.haveBlocks ?? new Set<string>();
    const visitedCommits = new Set<string>();
    const visitedBlocks = new Set<string>();
    const blocks: OrderedBlockEntry[] = [];
    const commits: CommitRecord[] = [];
    const stats = { skippedBlocks: 0, skippedCommits: 0 };
    yield* walkCommitPostOrder(
      store,
      head.commitId,
      haveCommits,
      haveBlocks,
      visitedCommits,
      visitedBlocks,
      blocks,
      commits,
      stats,
      options.includeAncestors ?? true
    );
    return {
      blocks,
      commits,
      headCommitId: head.commitId,
      skippedBlockCount: stats.skippedBlocks,
      skippedCommitCount: stats.skippedCommits,
    };
  });

export type DisWalkFetcher = (request: {
  readonly haveBlocks: readonly string[];
  readonly haveCommits: readonly string[];
  readonly targetRef: string;
}) => Effect.Effect<DisWalkBundle, LogicError>;

const verifySubtreePresent = (
  hash: string,
  store: BlockStore,
  visited: Set<string>
): Effect.Effect<boolean, LogicError> =>
  Effect.gen(function* () {
    if (visited.has(hash)) {
      return true;
    }
    visited.add(hash);
    const raw = yield* store.get(hash);
    if (raw === undefined) {
      return false;
    }
    const verified = yield* verifyProllyBlock(hash, raw);
    if (verified.kind === "internal") {
      for (const child of verified.children) {
        if (!(yield* verifySubtreePresent(child.hash, store, visited))) {
          return false;
        }
      }
    }
    return true;
  });

const verifyCommitBlocksPresent = (
  commit: CommitRecord,
  store: BlockStore
): Effect.Effect<boolean, LogicError> =>
  Effect.gen(function* () {
    const visited = new Set<string>();
    const roots = [
      commit.structureRoot,
      ...Object.values(commit.relationRoots),
    ];
    for (const r of roots) {
      if (!(yield* verifySubtreePresent(r.hash, store, visited))) {
        return false;
      }
    }
    return true;
  });

/** General O(delta) commit-DAG replica sync preserving ALL facts, retractions, schemas, rules, invariants, and bitemporal metadata, verifying every SHA-256 hash and values-before-pointer publish order. */
export const syncDistributedReplica = (
  localStore: DistributedStore,
  targetRef: string,
  fetchWalk: DisWalkFetcher,
  options: { readonly localBranch?: string } = {}
): Effect.Effect<DisSyncReport, LogicError> =>
  Effect.gen(function* () {
    const localBranch = options.localBranch ?? targetRef;
    const commitPrefix = `${localStore.prefix}commits/`;
    const blockPrefix = `${localStore.prefix}blocks/`;
    const localCommitFiles = yield* localStore.objectStore.list(commitPrefix);
    const localBlockFiles = yield* localStore.objectStore.list(blockPrefix);
    const haveCommits = localCommitFiles.map((p) =>
      p.slice(commitPrefix.length).replace(/\.json$/, "")
    );
    const haveBlocks = localBlockFiles.map((p) =>
      p.slice(blockPrefix.length).replace(/\.json$/, "")
    );

    const bundle = yield* fetchWalk({ haveBlocks, haveCommits, targetRef });

    // Phase 1: verify & persist every block bottom-up before any commit record.
    for (const entry of bundle.blocks) {
      const verified = yield* verifyProllyBlock(entry.hash, entry.node);
      yield* localStore.blockStore.put(entry.hash, verified);
    }

    // Phase 2: verify every commit's hash AND verify all referenced blocks actually exist in localStore!
    for (const rec of bundle.commits) {
      if (!verifyCommitRecordHash(rec)) {
        return yield* dbApiError("dis/sync", "corrupt commit", rec.commitId);
      }
      const allBlocksPresent = yield* verifyCommitBlocksPresent(
        rec,
        localStore.blockStore
      );
      if (!isCommitPublishOrdered(allBlocksPresent, true, false)) {
        return yield* dbApiError(
          "dis/sync",
          "publish barrier violated",
          rec.commitId
        );
      }
      yield* localStore.putVerifiedCommit(rec);
    }

    // Phase 3: verify headCommit and its complete block closure exist before advancing branch pointer.
    const headCommit = yield* localStore.getCommit(bundle.headCommitId);
    const headBlocksPresent = yield* verifyCommitBlocksPresent(
      headCommit,
      localStore.blockStore
    );
    if (!isCommitPublishOrdered(headBlocksPresent, true, true)) {
      return yield* dbApiError(
        "dis/sync",
        "publish barrier violated",
        localBranch
      );
    }
    yield* localStore.forceBranch(localBranch, bundle.headCommitId);
    return {
      branch: localBranch,
      headCommitId: bundle.headCommitId,
      transferredBlocks: bundle.blocks.length,
      transferredCommits: bundle.commits.length,
    };
  });

/** Epoch-fenced reconnect & subscription controller preserving listeners and deduping self-authored `requestId` broadcasts. */
export class EpochSyncController {
  private _epoch = 1;

  private readonly seenRequestIds = new Set<string>();

  private readonly listeners = new Set<(event: SyncCommitEvent) => void>();

  private readonly maxSeenIds: number;

  constructor(maxSeenIds = 512) {
    this.maxSeenIds = Math.max(16, maxSeenIds);
  }

  get epoch(): number {
    return this._epoch;
  }

  /** Advances the active epoch on disconnect/reconnect so in-flight events from prior epochs are fenced out. */
  advanceEpoch(): number {
    this._epoch += 1;
    return this._epoch;
  }

  /** Registers a listener that survives reconnects until explicitly unsubscribed. */
  subscribe(listener: (event: SyncCommitEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Marks a locally submitted `requestId` as already applied so its echoed broadcast is deduplicated. */
  recordLocalRequest(requestId: string): void {
    this.seenRequestIds.add(requestId);
    if (this.seenRequestIds.size > this.maxSeenIds) {
      const oldest = this.seenRequestIds.values().next().value;
      if (oldest !== undefined) {
        this.seenRequestIds.delete(oldest);
      }
    }
  }

  /** Delivers `event` to all listeners iff `event.epoch >= activeEpoch` and `requestId` is not a duplicate. Returns `true` if delivered. */
  deliver(event: SyncCommitEvent): boolean {
    if (!isSyncEpochCurrent(event.epoch, this._epoch)) {
      return false;
    }
    if (event.requestId !== undefined) {
      if (this.seenRequestIds.has(event.requestId)) {
        return false;
      }
      this.recordLocalRequest(event.requestId);
    }
    for (const listener of this.listeners) {
      listener(event);
    }
    return true;
  }
}
