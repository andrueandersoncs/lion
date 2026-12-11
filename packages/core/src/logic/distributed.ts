/**
 * Distributed Index Space (`DistributedStore`): content-addressed Merkle Commit DAG, per-relation Prolly trees with O(k log N) updates, CAS-fenced branching, 3-way CALM-aware merging, O(delta) diffing, and two-layer auditing.
 */

import { Effect, Result } from "effect";
import type { LogicError } from "@/errors/evaluation";
import type { LogicDatabase } from "@/logic/database";
import { dbApiError } from "@/logic/datomic";
import { canDeleteBranch } from "@/logic/distributed-kernel";
import {
  buildCommitPayloadImpl,
  buildRelationRootIncremental,
  collectFusedRootsImpl,
  diffCommitsImpl,
  encodeStructureEntries,
  mergeBranchImpl,
  verifyCommitChainImpl,
} from "@/logic/distributed-ops";
import { DistributedSnapshot } from "@/logic/distributed-rows";
import {
  type BranchHeadRecord,
  type BranchRegistryRecord,
  type CommitAuditReport,
  type CommitDiffReport,
  type CommitRecord,
  computeCommitId,
  type DisCommitOptions,
  type DistributedStoreOptions,
  encodeDisJsonBytes,
  isValidBranchName,
  type MergeBranchOptions,
  type MergeBranchResult,
  normalizeDisPrefix,
  ownBranchHead,
  ownBranchSeq,
  padDisSeq,
  persistDisCommitRecord,
  validateDisCommitOptions,
  verifyCommitRecordHash,
} from "@/logic/distributed-types";
import {
  type ObjectStore,
  ObjectStoreBlockStore,
  readJsonObject,
  writeJsonObject,
} from "@/logic/object-store";
import {
  buildProllyTree,
  CachedBlockStore,
  type ProllyOptions,
  type ProllyRoot,
  type ProllyWarmOptions,
  type ProllyWarmReport,
  warmProllyRoots,
} from "@/logic/prolly";
import { safeStdlib } from "@/modules/index";
import type { EvaluationError } from "@/types/evaluation";

/** Distributed Index Space store built on any `ObjectStore` (Memory, FS, SQLite, HTTP/S3, Durable Objects). */
export class DistributedStore {
  readonly objectStore: ObjectStore;

  readonly rawBlockStore: ObjectStoreBlockStore;

  readonly blockStore: CachedBlockStore;

  readonly prefix: string;

  readonly prollyOptions: ProllyOptions;

  readonly defaultCommitGraph: boolean;

  readonly defaultFuseRoots: boolean;

  constructor(objectStore: ObjectStore, options: DistributedStoreOptions = {}) {
    this.objectStore = objectStore;
    this.prefix = normalizeDisPrefix(options.prefix ?? "dis/");
    this.prollyOptions = options.prollyOptions ?? {};
    this.defaultCommitGraph = options.commitGraph ?? true;
    this.defaultFuseRoots = options.fuseRoots ?? false;
    this.rawBlockStore = new ObjectStoreBlockStore(
      objectStore,
      `${this.prefix}blocks/`
    );
    this.blockStore = new CachedBlockStore(
      this.rawBlockStore,
      options.cacheMaxBlocks ?? 1024
    );
  }

  commitPath(commitId: string): string {
    return `${this.prefix}commits/${commitId}.json`;
  }

  branchRefPrefix(branch: string): string {
    return `${this.prefix}refs/${encodeURIComponent(branch)}/`;
  }

  branchRegistryPrefix(): string {
    return `${this.prefix}branches/`;
  }

  /** Reads the latest durable branch registry (all live branches -> head commitId). */
  readBranchRegistry(): Effect.Effect<BranchRegistryRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const files = yield* this.objectStore.list(this.branchRegistryPrefix());
      const latest = files.at(-1);
      if (latest === undefined) {
        return { branches: {}, generation: 0, updatedAtMs: 0 };
      }
      const parsed = yield* readJsonObject<BranchRegistryRecord>(
        this.objectStore,
        latest,
        `branch registry ${latest}`
      );
      if (parsed === undefined) {
        return yield* dbApiError(
          "dis/branches",
          "unreadable branch registry",
          latest
        );
      }
      return parsed;
    });
  }

  private casBranchRegistry(
    mutate: (current: BranchRegistryRecord) => Effect.Effect<
      {
        readonly branches: Readonly<Record<string, string>>;
        readonly branchSeqs?: Readonly<Record<string, number>>;
      },
      LogicError
    >
  ): Effect.Effect<BranchRegistryRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      for (let attempt = 0; attempt < 32; attempt += 1) {
        const current = yield* this.readBranchRegistry();
        const updated = yield* mutate(current);
        const next: BranchRegistryRecord = {
          branches: updated.branches,
          ...(updated.branchSeqs === undefined
            ? current.branchSeqs === undefined
              ? {}
              : { branchSeqs: current.branchSeqs }
            : { branchSeqs: updated.branchSeqs }),
          generation: current.generation + 1,
          updatedAtMs: Date.now(),
        };
        const path = `${this.branchRegistryPrefix()}${padDisSeq(next.generation)}.json`;
        const outcome = yield* Effect.result(
          this.objectStore.putIfNotExists(path, encodeDisJsonBytes(next))
        );
        if (Result.isSuccess(outcome)) {
          return next;
        }
        if (outcome.failure._tag !== "ConflictError") {
          return yield* Effect.fail(outcome.failure);
        }
      }
      return yield* dbApiError(
        "dis/branches",
        "CAS retries exhausted",
        "branch registry"
      );
    });
  }

  private readLatestBranchHead(
    branch: string
  ): Effect.Effect<BranchHeadRecord | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const files = yield* this.objectStore.list(this.branchRefPrefix(branch));
      const latest = files.at(-1);
      if (latest === undefined) {
        return undefined;
      }
      return yield* readJsonObject<BranchHeadRecord>(
        this.objectStore,
        latest,
        `branch ref ${latest}`
      );
    });
  }

  private publishBranchHead(
    branch: string,
    commitId: string,
    expectedParent?: string,
    enforceExpected = false
  ): Effect.Effect<BranchHeadRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      for (let attempt = 0; attempt < 32; attempt += 1) {
        const regBefore = yield* this.readBranchRegistry();
        const curHead = ownBranchHead(regBefore.branches, branch);
        if (enforceExpected && curHead !== expectedParent) {
          return yield* dbApiError(
            "dis/commit",
            "branch head conflict",
            `${branch} moved to ${curHead ?? "none"}`
          );
        }
        const curRef = yield* this.readLatestBranchHead(branch);
        const nextSeq =
          Math.max(
            curRef?.seq ?? 0,
            ownBranchSeq(regBefore.branchSeqs, branch)
          ) + 1;
        const next: BranchHeadRecord = {
          branch,
          commitId,
          seq: nextSeq,
          updatedAtMs: Date.now(),
        };
        const path = `${this.branchRefPrefix(branch)}${padDisSeq(next.seq)}.json`;
        const putRes = yield* Effect.result(
          this.objectStore.putIfNotExists(path, encodeDisJsonBytes(next))
        );
        if (Result.isSuccess(putRes)) {
          yield* this.casBranchRegistry((reg) => {
            const regHead = ownBranchHead(reg.branches, branch);
            if (enforceExpected && regHead !== expectedParent) {
              return dbApiError(
                "dis/commit",
                "branch head conflict",
                `${branch} moved to ${regHead ?? "none"}`
              );
            }
            const curSeq = ownBranchSeq(reg.branchSeqs, branch);
            if (next.seq <= curSeq) {
              return Effect.succeed({
                branches: reg.branches,
                ...(reg.branchSeqs === undefined
                  ? {}
                  : { branchSeqs: reg.branchSeqs }),
              });
            }
            return Effect.succeed({
              branches: { ...reg.branches, [branch]: commitId },
              branchSeqs: { ...(reg.branchSeqs ?? {}), [branch]: next.seq },
            });
          });
          return next;
        }
        if (putRes.failure._tag !== "ConflictError") {
          return yield* Effect.fail(putRes.failure);
        }
      }
      return yield* dbApiError(
        "dis/commit",
        "CAS retries exhausted",
        `branch ${branch}`
      );
    });
  }

  /** Reads an immutable `CommitRecord` by `commitId`, failing closed if missing or tampered. */
  getCommit(commitId: string): Effect.Effect<CommitRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const record = yield* readJsonObject<CommitRecord>(
        this.objectStore,
        this.commitPath(commitId),
        `commit ${commitId}`
      );
      if (record === undefined) {
        return yield* dbApiError("dis/commit", "missing commit", commitId);
      }
      if (!verifyCommitRecordHash(record) || record.commitId !== commitId) {
        return yield* dbApiError("dis/commit", "corrupt commit", commitId);
      }
      return record;
    });
  }

  /** Resolves either a branch name or a direct commitId to a verified `CommitRecord`. */
  resolveRef(
    branchOrCommitId: string
  ): Effect.Effect<CommitRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const reg = yield* this.readBranchRegistry();
      const headId =
        ownBranchHead(reg.branches, branchOrCommitId) ?? branchOrCommitId;
      return yield* this.getCommit(headId);
    });
  }

  /** Lists all live branches and their head commit IDs. */
  listBranches(): Effect.Effect<Readonly<Record<string, string>>, LogicError> {
    return Effect.map(this.readBranchRegistry(), (reg) => reg.branches);
  }

  /** Returns the head `commitId` for `branch`, or `undefined` if `branch` does not exist. */
  branchHead(branch: string): Effect.Effect<string | undefined, LogicError> {
    return Effect.map(this.readBranchRegistry(), (reg) =>
      ownBranchHead(reg.branches, branch)
    );
  }

  /** Commits `database` onto `branch` (default `"main"`) enforcing the verified values-before-pointer publish barrier. */
  commit(
    database: LogicDatabase,
    options: DisCommitOptions = {}
  ): Effect.Effect<CommitRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const branch = options.branch ?? "main";
      yield* validateDisCommitOptions(branch, options);
      const parentHeadId = yield* this.branchHead(branch);
      const parentCommit =
        parentHeadId === undefined
          ? undefined
          : yield* this.getCommit(parentHeadId);
      const keepGraph = options.commitGraph ?? this.defaultCommitGraph;
      const defaultParents = parentHeadId === undefined ? [] : [parentHeadId];
      const parents = keepGraph ? (options.parents ?? defaultParents) : [];
      const structEntries = yield* encodeStructureEntries(database);
      const structureRoot = yield* buildProllyTree(
        structEntries,
        this.blockStore,
        this.prollyOptions
      );
      const relationRoots: Record<string, ProllyRoot> = {};
      for (const relName of [...database.relations.keys()].sort()) {
        relationRoots[relName] = yield* buildRelationRootIncremental(
          database,
          relName,
          parentCommit?.relationRoots[relName],
          this.blockStore,
          this.prollyOptions
        );
      }
      const fusedRoots = yield* collectFusedRootsImpl(
        this.blockStore,
        structureRoot,
        relationRoots,
        options.fuseRoots ?? this.defaultFuseRoots
      );
      const payload = buildCommitPayloadImpl(
        branch,
        parents,
        structureRoot,
        relationRoots,
        fusedRoots,
        database,
        parentCommit?.tx ?? 0,
        options
      );
      const commitId = computeCommitId(payload);
      const record: CommitRecord = { ...payload, commitId };
      yield* persistDisCommitRecord(
        this.objectStore,
        this.blockStore,
        this.commitPath(commitId),
        record
      );
      yield* this.publishBranchHead(branch, commitId, parentHeadId, true);
      return record;
    });
  }

  /** Creates a new branch pointing at the exact commit of `fromBranchOrCommit` in O(1). */
  branch(
    fromBranchOrCommit: string,
    newBranch: string
  ): Effect.Effect<BranchHeadRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (
        !isValidBranchName(newBranch) ||
        (!canDeleteBranch(newBranch) && newBranch !== "main")
      ) {
        return yield* dbApiError(
          "dis/branch",
          "invalid branch name",
          newBranch
        );
      }
      if ((yield* this.branchHead(newBranch)) !== undefined) {
        return yield* dbApiError("dis/branch", "branch exists", newBranch);
      }
      const target = yield* this.resolveRef(fromBranchOrCommit);
      return yield* this.publishBranchHead(
        newBranch,
        target.commitId,
        undefined,
        true
      );
    });
  }

  /** Deletes a non-protected branch (rejects `main` and empty names via verified `canDeleteBranch`). */
  deleteBranch(branch: string): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (!canDeleteBranch(branch)) {
        return yield* dbApiError("dis/branch", "protected branch", branch);
      }
      yield* this.casBranchRegistry((reg) => {
        if (ownBranchHead(reg.branches, branch) === undefined) {
          return dbApiError("dis/branch", "unknown branch", branch);
        }
        const next = { ...reg.branches };
        delete next[branch];
        return Effect.succeed({
          branches: next,
          ...(reg.branchSeqs === undefined
            ? {}
            : { branchSeqs: reg.branchSeqs }),
        });
      });
    });
  }

  /** Resets `branch` to point at verified existing `targetCommitId` (disaster recovery / rollback). */
  forceBranch(
    branch: string,
    targetCommitId: string
  ): Effect.Effect<BranchHeadRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (!isValidBranchName(branch)) {
        return yield* dbApiError("dis/branch", "invalid branch name", branch);
      }
      const target = yield* this.getCommit(targetCommitId);
      return yield* this.publishBranchHead(branch, target.commitId);
    });
  }

  /** Opens an O(1) lazy demand-paged `DistributedSnapshot` without reading any relation blocks. */
  openSnapshot(
    branchOrCommitId: string,
    environment: Record<string, unknown> = safeStdlib
  ): Effect.Effect<DistributedSnapshot, LogicError> {
    return Effect.map(
      this.resolveRef(branchOrCommitId),
      (commit) => new DistributedSnapshot(commit, this.blockStore, environment)
    );
  }

  /** Materializes the full `LogicDatabase` for `branch`. */
  branchAsDb(
    branch: string,
    environment: Record<string, unknown> = safeStdlib
  ): Effect.Effect<LogicDatabase, EvaluationError> {
    return Effect.flatMap(this.openSnapshot(branch, environment), (snap) =>
      snap.materializeDatabase()
    );
  }

  /** Materializes the full `LogicDatabase` at an immutable `commitId`. */
  commitAsDb(
    commitId: string,
    environment: Record<string, unknown> = safeStdlib
  ): Effect.Effect<LogicDatabase, EvaluationError> {
    return Effect.flatMap(this.openSnapshot(commitId, environment), (snap) =>
      snap.materializeDatabase()
    );
  }

  /** Walks parent commit history from `branchOrCommitId` up to `limit` commits (breadth-first newest-first). */
  branchHistory(
    branchOrCommitId: string,
    limit = 64
  ): Effect.Effect<readonly CommitRecord[], LogicError> {
    return Effect.gen({ self: this }, function* () {
      const start = yield* this.resolveRef(branchOrCommitId);
      const out: CommitRecord[] = [];
      const visited = new Set<string>();
      const queue: CommitRecord[] = [start];
      while (queue.length > 0 && out.length < limit) {
        const cur = queue.shift() as CommitRecord;
        if (visited.has(cur.commitId)) {
          continue;
        }
        visited.add(cur.commitId);
        out.push(cur);
        for (const pid of cur.parents) {
          if (!visited.has(pid)) {
            queue.push(yield* this.getCommit(pid));
          }
        }
      }
      return out;
    });
  }

  /** Finds the lowest common ancestor commit between `commitA` and `commitB`, or `undefined` if disjoint. */
  findLca(
    commitA: string,
    commitB: string
  ): Effect.Effect<string | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const histA = yield* this.branchHistory(commitA, 512);
      const ancestorsA = new Set(histA.map((c) => c.commitId));
      const histB = yield* this.branchHistory(commitB, 512);
      for (const rec of histB) {
        if (ancestorsA.has(rec.commitId)) {
          return rec.commitId;
        }
      }
      return undefined;
    });
  }

  /** Computes O(delta) per-relation diff between two commits, skipping unchanged `ProllyRoot` hashes in O(1). */
  diffCommits(
    fromCommitId: string,
    toCommitId: string
  ): Effect.Effect<CommitDiffReport, LogicError> {
    return diffCommitsImpl(this, fromCommitId, toCommitId);
  }

  /** 3-way merges `sourceBranch` into `targetBranch` using O(delta) Prolly diff + CALM confluence verification. */
  mergeBranch(
    sourceBranch: string,
    targetBranch: string,
    environment: Record<string, unknown> = safeStdlib,
    options: MergeBranchOptions = {}
  ): Effect.Effect<MergeBranchResult, EvaluationError> {
    return mergeBranchImpl(
      this,
      sourceBranch,
      targetBranch,
      environment,
      options
    );
  }

  /** Two-layer cryptographic Merkle audit: Layer 1 commit DAG hashes; Layer 2 (`deep: true`) all reachable Prolly blocks. */
  verifyCommitChain(
    branchOrCommitId: string,
    options: { readonly deep?: boolean } = {}
  ): Effect.Effect<CommitAuditReport, LogicError> {
    return verifyCommitChainImpl(this, branchOrCommitId, options.deep ?? false);
  }

  /** BFS parallel warming of a commit's Prolly trees into the L1 `CachedBlockStore`. */
  warmCommit(
    branchOrCommitId: string,
    options: ProllyWarmOptions & { readonly relations?: readonly string[] } = {}
  ): Effect.Effect<ProllyWarmReport, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const commit = yield* this.resolveRef(branchOrCommitId);
      const roots: ProllyRoot[] = [commit.structureRoot];
      const rels = options.relations ?? Object.keys(commit.relationRoots);
      for (const name of rels) {
        const r = commit.relationRoots[name];
        if (r !== undefined) {
          roots.push(r);
        }
      }
      return yield* warmProllyRoots(roots, this.blockStore, options);
    });
  }

  /** Stores an externally verified `CommitRecord` directly (used by `syncDistributedReplica`). */
  putVerifiedCommit(record: CommitRecord): Effect.Effect<void, LogicError> {
    if (!verifyCommitRecordHash(record)) {
      return dbApiError("dis/sync", "corrupt commit", record.commitId);
    }
    return writeJsonObject(
      this.objectStore,
      this.commitPath(record.commitId),
      record
    );
  }
}

/** Opens a `DistributedStore` backed by any `ObjectStore`. */
export const openDistributedStore = (
  objectStore: ObjectStore,
  options: DistributedStoreOptions = {}
): DistributedStore => new DistributedStore(objectStore, options);
