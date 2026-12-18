/**
 * Unified content-addressed durable persistence layer (`DistributedStore`)
 * backed by `ObjectStore` + `@lionlang/core` (`DatalogEngine`, `saveDatabase`,
 * `loadDatabase`, `snapshotDatabase`, `sha256Hex`, `prollyRoot`, `mergeKv3`).
 */

import {
  canonicalSortedJson,
  DatalogEngine,
  type JsonExpr,
  keyCmp,
  loadDatabase,
  sha256Hex,
  snapshotDatabase,
} from "@lionlang/core";
import {
  auditCommitDag,
  decodeBranchRef,
  decodeCommitRecord,
  decodeIdempotencyRecord,
  decodeVerifiedSnapshot,
  findLowestCommonAncestor,
  GcRootsStore,
  type IdempotencyRecord,
  sweepDistributedStore,
  walkCommitLog,
} from "./distributed-maintenance.ts";
import {
  type BranchRef,
  type CommitAuditReport,
  type CommitDiff,
  type CommitOptions,
  type CommitRecord,
  computeCommitId,
  type DistributedStoreOptions,
  diffDatabases,
  encodeJsonBytes,
  formatOutcomeFailure,
  type GcOptions,
  type GcResult,
  isValidBranchName,
  type MergeOptions,
  type MergeResult,
  mergeDatabases3Way,
  normalizePrefix,
  parseProgramOrDb,
  putContentAddressed,
  type StoredSnapshot,
  utf8Enc,
  validateBranchName,
} from "./distributed-ops.ts";
import {
  ConflictError,
  normalizeObjectKey,
  type ObjectStore,
  StoreError,
} from "./object-store.ts";

export { GcRootsStore } from "./distributed-maintenance.ts";
export type {
  BranchRef,
  CommitAuditIssue,
  CommitAuditReport,
  CommitDiff,
  CommitOptions,
  CommitRecord,
  DiffFact,
  DistributedStoreOptions,
  GcOptions,
  GcResult,
  GcRootPin,
  MergeConflict,
  MergeOptions,
  MergeResult,
} from "./distributed-ops.ts";

/** Content-addressed, branch-aware durable Lion database store built on `ObjectStore` + `@lionlang/core`. */
export class DistributedStore {
  readonly gcRoots: GcRootsStore;

  readonly objectStore: ObjectStore;

  readonly prefix: string;

  private readonly nowFn: () => number;

  constructor(store: ObjectStore, opts: DistributedStoreOptions = {}) {
    this.objectStore = store;
    this.prefix = normalizePrefix(opts.prefix);
    this.nowFn = opts.now ?? (() => Date.now());
    this.gcRoots = new GcRootsStore(store, this.prefix, this.nowFn);
  }

  private branchKey(branch: string): string {
    return `${this.prefix}refs/heads/${encodeURIComponent(validateBranchName(branch))}.json`;
  }

  private epochPrefix(branch: string): string {
    return `${this.prefix}refs/epochs/${encodeURIComponent(validateBranchName(branch))}/`;
  }

  private epochKey(branch: string, epoch: number): string {
    return `${this.epochPrefix(branch)}${String(epoch).padStart(12, "0")}.json`;
  }

  private commitKey(commitId: string): string {
    return `${this.prefix}commits/${normalizeObjectKey(commitId)}.json`;
  }

  private snapshotKey(hash: string): string {
    return `${this.prefix}snapshots/${normalizeObjectKey(hash)}.json`;
  }

  private idempotencyKeyPath(branch: string, key: string): string {
    return `${this.prefix}idempotency/${encodeURIComponent(validateBranchName(branch))}/${sha256Hex(key)}.json`;
  }

  private async advanceBranch(
    branch: string,
    epoch: number,
    headCommitId: string | null,
    timestampMs: number
  ): Promise<BranchRef> {
    const nextRef: BranchRef = {
      branch,
      epoch,
      headCommitId,
      updatedAtMs: timestampMs,
    };
    const bytes = encodeJsonBytes(nextRef);
    await this.objectStore.putIfAbsent(this.epochKey(branch, epoch), bytes);
    await this.objectStore.put(this.branchKey(branch), bytes);
    return nextRef;
  }

  async listBranches(): Promise<readonly BranchRef[]> {
    const keys = await this.objectStore.list(`${this.prefix}refs/heads/`);
    const refs: BranchRef[] = [];
    for (const key of keys) {
      if (!key.endsWith(".json")) {
        continue;
      }
      const raw = await this.objectStore.get(key);
      if (raw !== undefined) {
        refs.push(decodeBranchRef(raw, key));
      }
    }
    return refs.sort((a, b) => keyCmp(a.branch, b.branch));
  }

  async getBranchHead(branch: string): Promise<BranchRef | undefined> {
    const raw = await this.objectStore.get(this.branchKey(branch));
    return raw === undefined
      ? undefined
      : decodeBranchRef(raw, `branch "${branch}"`);
  }

  async createBranch(branch: string, fromRef?: string): Promise<BranchRef> {
    const valid = validateBranchName(branch);
    if ((await this.getBranchHead(valid)) !== undefined) {
      throw new ConflictError(`Branch "${valid}" already exists.`);
    }
    let headCommitId: string | null = null;
    if (fromRef !== undefined) {
      const resolved = await this.resolveRef(fromRef);
      if (resolved === undefined) {
        throw new StoreError(
          `Cannot create branch "${valid}": unknown ref "${fromRef}".`,
          "NOT_FOUND"
        );
      }
      headCommitId = resolved;
    }
    return this.advanceBranch(valid, 1, headCommitId, this.nowFn());
  }

  async deleteBranch(branch: string): Promise<void> {
    const valid = validateBranchName(branch);
    await this.objectStore.delete(this.branchKey(valid));
    for (const key of await this.objectStore.list(this.epochPrefix(valid))) {
      await this.objectStore.delete(key);
    }
  }

  async getCommit(commitId: string): Promise<CommitRecord | undefined> {
    const raw = await this.objectStore.get(this.commitKey(commitId));
    return raw === undefined
      ? undefined
      : decodeCommitRecord(raw, `commit "${commitId}"`);
  }

  async resolveRef(ref: string): Promise<string | undefined> {
    if (isValidBranchName(ref)) {
      const branch = await this.getBranchHead(ref);
      if (branch !== undefined) {
        return branch.headCommitId ?? undefined;
      }
    }
    return (await this.getCommit(ref))?.commitId;
  }

  async loadSnapshot(ref: string): Promise<DatalogEngine> {
    const cid = await this.resolveRef(ref);
    if (cid === undefined) {
      throw new StoreError(`Unknown ref "${ref}".`, "NOT_FOUND");
    }
    const commit = await this.getCommit(cid);
    if (commit === undefined) {
      throw new StoreError(`Missing commit "${cid}".`, "NOT_FOUND");
    }
    const raw = await this.objectStore.get(
      this.snapshotKey(commit.snapshotHash)
    );
    if (raw === undefined) {
      throw new StoreError(
        `Missing snapshot "${commit.snapshotHash}" for commit "${cid}".`,
        "NOT_FOUND"
      );
    }
    const parsed = decodeVerifiedSnapshot(raw, commit.snapshotHash, cid);
    const loaded = loadDatabase(parsed.program);
    if (loaded.tag !== "ok") {
      throw new StoreError(
        `Corrupt snapshot program for commit "${cid}": ${formatOutcomeFailure(loaded)}`,
        "CORRUPT_DATA"
      );
    }
    return loaded.value;
  }

  async log(
    ref: string,
    opts?: { readonly limit?: number }
  ): Promise<readonly CommitRecord[]> {
    const startCid = await this.resolveRef(ref);
    if (startCid === undefined) {
      return [];
    }
    return walkCommitLog(startCid, (cid) => this.getCommit(cid), opts?.limit);
  }

  async commit(
    branch: string,
    programOrDb: DatalogEngine | JsonExpr,
    opts: CommitOptions = {}
  ): Promise<CommitRecord> {
    const validBranch = validateBranchName(branch);
    const { db, program } = parseProgramOrDb(programOrDb);
    const snapshotText = canonicalSortedJson({
      format: "lion-snapshot-v2",
      program,
    } satisfies StoredSnapshot);
    const snapshotHash = sha256Hex(snapshotText);

    if (opts.idempotencyKey !== undefined) {
      const existingRaw = await this.objectStore.get(
        this.idempotencyKeyPath(validBranch, opts.idempotencyKey)
      );
      if (existingRaw !== undefined) {
        const prev = decodeIdempotencyRecord(existingRaw, "idempotency record");
        if (prev.snapshotHash !== snapshotHash) {
          throw new ConflictError(
            `Idempotency key "${opts.idempotencyKey}" already used for different snapshot.`,
            { actual: snapshotHash, expected: prev.snapshotHash }
          );
        }
        const existingCommit = await this.getCommit(prev.commitId);
        if (existingCommit !== undefined) {
          return existingCommit;
        }
      }
    }

    const currentRef = await this.getBranchHead(validBranch);
    const currentParent = currentRef?.headCommitId ?? null;
    if (
      opts.expectedParent !== undefined &&
      opts.expectedParent !== currentParent
    ) {
      throw new ConflictError(
        `OCC conflict on branch "${validBranch}": expected parent ${String(opts.expectedParent)}, found ${String(currentParent)}.`,
        {
          actual: currentParent ?? "null",
          expected: opts.expectedParent ?? "null",
        }
      );
    }

    const snapInfo = snapshotDatabase(db);
    const parents =
      opts.parents ?? (currentParent === null ? [] : [currentParent]);
    const timestampMs = opts.timestampMs ?? this.nowFn();
    const body: Omit<CommitRecord, "commitId"> = {
      baseFactCount: snapInfo.baseFactCount,
      branch: validBranch,
      merkleRoot: snapInfo.merkleRoot,
      ...(opts.message === undefined ? {} : { message: opts.message }),
      ...(opts.metadata === undefined ? {} : { metadata: opts.metadata }),
      parents,
      relations: snapInfo.relations.map((r) => r.name),
      ruleCount: snapInfo.ruleCount,
      snapshotHash,
      timestampMs,
    };
    const commitId = computeCommitId(body);
    const record: CommitRecord = { ...body, commitId };

    await putContentAddressed(
      this.objectStore,
      this.snapshotKey(snapshotHash),
      utf8Enc.encode(snapshotText)
    );
    await putContentAddressed(
      this.objectStore,
      this.commitKey(commitId),
      encodeJsonBytes(record)
    );
    await this.advanceBranch(
      validBranch,
      (currentRef?.epoch ?? 0) + 1,
      commitId,
      timestampMs
    );

    if (opts.idempotencyKey !== undefined) {
      await putContentAddressed(
        this.objectStore,
        this.idempotencyKeyPath(validBranch, opts.idempotencyKey),
        encodeJsonBytes({ commitId, snapshotHash } satisfies IdempotencyRecord)
      );
    }
    return record;
  }

  private async resolveRefOrEmptyDb(
    ref: string
  ): Promise<{ readonly commitId: string | null; readonly db: DatalogEngine }> {
    if (isValidBranchName(ref)) {
      const branch = await this.getBranchHead(ref);
      if (branch !== undefined) {
        return branch.headCommitId === null
          ? { commitId: null, db: new DatalogEngine() }
          : {
              commitId: branch.headCommitId,
              db: await this.loadSnapshot(branch.headCommitId),
            };
      }
    }
    const commit = await this.getCommit(ref);
    if (commit === undefined) {
      throw new StoreError(`Unknown ref "${ref}".`, "NOT_FOUND");
    }
    return {
      commitId: commit.commitId,
      db: await this.loadSnapshot(commit.commitId),
    };
  }

  async diff(fromRef: string, toRef: string): Promise<CommitDiff> {
    const from = await this.resolveRefOrEmptyDb(fromRef);
    const to = await this.resolveRefOrEmptyDb(toRef);
    return diffDatabases(from.db, to.db, from.commitId, to.commitId);
  }

  async merge(
    targetBranch: string,
    sourceBranch: string,
    opts: MergeOptions = {}
  ): Promise<MergeResult> {
    const targetRef = await this.getBranchHead(targetBranch);
    if (targetRef === undefined) {
      throw new StoreError(
        `Target branch "${targetBranch}" does not exist.`,
        "NOT_FOUND"
      );
    }
    const sourceRef = await this.getBranchHead(sourceBranch);
    if (sourceRef === undefined) {
      throw new StoreError(
        `Source branch "${sourceBranch}" does not exist.`,
        "NOT_FOUND"
      );
    }
    if (sourceRef.headCommitId === null) {
      const targetCommit =
        targetRef.headCommitId === null
          ? undefined
          : await this.getCommit(targetRef.headCommitId);
      return {
        baseCommitId: targetRef.headCommitId,
        ...(targetCommit === undefined ? {} : { commit: targetCommit }),
        conflicts: [],
        status: "up-to-date",
      };
    }
    const sourceCommit = await this.getCommit(sourceRef.headCommitId);
    if (sourceCommit === undefined) {
      throw new StoreError(
        `Missing source commit "${sourceRef.headCommitId}".`,
        "NOT_FOUND"
      );
    }
    if (targetRef.headCommitId === sourceRef.headCommitId) {
      return {
        baseCommitId: targetRef.headCommitId,
        commit: sourceCommit,
        conflicts: [],
        status: "up-to-date",
      };
    }
    const lca =
      targetRef.headCommitId === null
        ? null
        : await findLowestCommonAncestor(
            targetRef.headCommitId,
            sourceRef.headCommitId,
            (cid) => this.getCommit(cid)
          );
    if (lca === sourceRef.headCommitId) {
      const targetCommit = await this.getCommit(
        targetRef.headCommitId as string
      );
      return {
        baseCommitId: lca,
        ...(targetCommit === undefined ? {} : { commit: targetCommit }),
        conflicts: [],
        status: "up-to-date",
      };
    }
    if (
      (targetRef.headCommitId === null || lca === targetRef.headCommitId) &&
      !opts.noFastForward
    ) {
      if (
        opts.maxFacts !== undefined &&
        sourceCommit.baseFactCount > opts.maxFacts
      ) {
        throw new StoreError(
          `Database fact count (${sourceCommit.baseFactCount}) exceeds configured maxFacts limit (${opts.maxFacts}).`,
          "INVALID_SPEC"
        );
      }
      await this.advanceBranch(
        targetRef.branch,
        targetRef.epoch + 1,
        sourceRef.headCommitId,
        opts.timestampMs ?? this.nowFn()
      );
      return {
        baseCommitId: lca,
        commit: sourceCommit,
        conflicts: [],
        status: "fast-forward",
      };
    }

    const baseDb =
      lca === null ? new DatalogEngine() : await this.loadSnapshot(lca);
    const targetDb =
      targetRef.headCommitId === null
        ? new DatalogEngine()
        : await this.loadSnapshot(targetRef.headCommitId);
    const sourceDb = await this.loadSnapshot(sourceRef.headCommitId);
    const merged = mergeDatabases3Way(
      baseDb,
      targetDb,
      sourceDb,
      opts.conflictStrategy ?? "fail"
    );
    if (merged.conflicts.length > 0 || merged.program === undefined) {
      return {
        baseCommitId: lca,
        conflicts: merged.conflicts,
        status: "conflict",
      };
    }
    if (
      opts.maxFacts !== undefined &&
      (merged.baseFactCount ?? 0) > opts.maxFacts
    ) {
      throw new StoreError(
        `Database fact count (${merged.baseFactCount ?? 0}) exceeds configured maxFacts limit (${opts.maxFacts}).`,
        "INVALID_SPEC"
      );
    }
    const parents =
      targetRef.headCommitId === null
        ? [sourceRef.headCommitId]
        : [targetRef.headCommitId, sourceRef.headCommitId];
    const mergeCommit = await this.commit(targetRef.branch, merged.program, {
      expectedParent: targetRef.headCommitId,
      message:
        opts.message ?? `Merge ${sourceRef.branch} into ${targetRef.branch}`,
      ...(opts.metadata === undefined ? {} : { metadata: opts.metadata }),
      parents,
      ...(opts.timestampMs === undefined
        ? {}
        : { timestampMs: opts.timestampMs }),
    });
    return {
      baseCommitId: lca,
      commit: mergeCommit,
      conflicts: [],
      status: "merged",
    };
  }

  async audit(
    ref: string,
    opts?: { readonly deep?: boolean }
  ): Promise<CommitAuditReport> {
    let headCommitId: string | undefined;
    if (isValidBranchName(ref)) {
      const branch = await this.getBranchHead(ref);
      if (branch !== undefined) {
        if (branch.headCommitId === null) {
          throw new StoreError(
            `Branch "${ref}" has no commits to audit.`,
            "NOT_FOUND"
          );
        }
        if (typeof branch.headCommitId !== "string") {
          throw new StoreError(
            `Corrupt branch metadata for "${ref}".`,
            "CORRUPT_DATA"
          );
        }
        headCommitId = branch.headCommitId;
      }
    }
    if (headCommitId === undefined) {
      let commitExists = false;
      try {
        commitExists =
          (await this.objectStore.stat(this.commitKey(ref))) !== undefined;
      } catch (err) {
        if (err instanceof StoreError && err.code === "INVALID_KEY") {
          commitExists = false;
        } else {
          throw err;
        }
      }
      if (!commitExists) {
        throw new StoreError(`Cannot audit unknown ref "${ref}".`, "NOT_FOUND");
      }
      headCommitId = ref;
    }
    return auditCommitDag(
      this.objectStore,
      this.prefix,
      headCommitId,
      opts?.deep ?? false
    );
  }

  async gc(opts: GcOptions = {}): Promise<GcResult> {
    const branches = await this.listBranches();
    return sweepDistributedStore(
      this.objectStore,
      this.prefix,
      branches,
      this.gcRoots,
      (cid) => this.getCommit(cid),
      opts
    );
  }
}

/** Opens a unified `DistributedStore` backed by any `ObjectStore`. */
export const openDistributedStore = (
  store: ObjectStore,
  opts?: DistributedStoreOptions
): DistributedStore => new DistributedStore(store, opts);
