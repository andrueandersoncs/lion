/**
 * Cryptographic integrity auditing (`auditCommitDag`) and reachability-based
 * garbage collection (`sweepDistributedStore`) for `DistributedStore`.
 */

import { keyCmp, loadDatabase, sha256Hex } from "@lionlang/core";
import {
  type BranchRef,
  type CommitAuditIssue,
  type CommitAuditReport,
  type CommitRecord,
  computeCommitId,
  computeDbMerkleRoot,
  decodeJsonBytes,
  encodeJsonBytes,
  formatOutcomeFailure,
  type GcOptions,
  type GcResult,
  type GcRootPin,
  isValidBranchName,
  normalizePrefix,
  type StoredSnapshot,
  utf8Dec,
  validatePinName,
} from "./distributed-ops.ts";
import {
  normalizeObjectKey,
  type ObjectStore,
  StoreError,
} from "./object-store.ts";

const isPlainObj = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const corrupt = (kind: string, label: string): StoreError =>
  new StoreError(`Corrupt ${kind} in ${label}.`, "CORRUPT_DATA");

export const decodeBranchRef = (
  bytes: Uint8Array,
  label: string
): BranchRef => {
  const p = decodeJsonBytes<unknown>(bytes, label);
  if (
    !isPlainObj(p) ||
    typeof p.branch !== "string" ||
    !isValidBranchName(p.branch) ||
    typeof p.epoch !== "number" ||
    !Number.isInteger(p.epoch) ||
    p.epoch < 0 ||
    !(
      p.headCommitId === null ||
      (typeof p.headCommitId === "string" && p.headCommitId.length > 0)
    ) ||
    typeof p.updatedAtMs !== "number" ||
    !Number.isFinite(p.updatedAtMs)
  ) {
    throw corrupt("branch metadata", label);
  }
  return p as unknown as BranchRef;
};

export const decodeCommitRecord = (
  bytes: Uint8Array,
  label: string
): CommitRecord => {
  const p = decodeJsonBytes<unknown>(bytes, label);
  if (
    !isPlainObj(p) ||
    typeof p.commitId !== "string" ||
    p.commitId.length === 0 ||
    typeof p.branch !== "string" ||
    typeof p.snapshotHash !== "string" ||
    p.snapshotHash.length === 0 ||
    typeof p.merkleRoot !== "string" ||
    !Array.isArray(p.parents) ||
    !p.parents.every((x) => typeof x === "string") ||
    !Array.isArray(p.relations) ||
    !p.relations.every((x) => typeof x === "string") ||
    typeof p.baseFactCount !== "number" ||
    !Number.isInteger(p.baseFactCount) ||
    p.baseFactCount < 0 ||
    typeof p.ruleCount !== "number" ||
    !Number.isInteger(p.ruleCount) ||
    p.ruleCount < 0 ||
    typeof p.timestampMs !== "number" ||
    !Number.isFinite(p.timestampMs)
  ) {
    throw corrupt("commit record", label);
  }
  return p as unknown as CommitRecord;
};

export interface IdempotencyRecord {
  readonly commitId: string;
  readonly snapshotHash: string;
}

export const decodeIdempotencyRecord = (
  bytes: Uint8Array,
  label: string
): IdempotencyRecord => {
  const p = decodeJsonBytes<unknown>(bytes, label);
  if (
    !isPlainObj(p) ||
    typeof p.commitId !== "string" ||
    p.commitId.length === 0 ||
    typeof p.snapshotHash !== "string" ||
    p.snapshotHash.length === 0
  ) {
    throw corrupt("idempotency record", label);
  }
  return p as unknown as IdempotencyRecord;
};

export const decodeGcRootPin = (
  bytes: Uint8Array,
  label: string
): GcRootPin => {
  const p = decodeJsonBytes<unknown>(bytes, label);
  if (
    !isPlainObj(p) ||
    typeof p.name !== "string" ||
    p.name.length === 0 ||
    typeof p.commitId !== "string" ||
    p.commitId.length === 0 ||
    typeof p.createdAtMs !== "number" ||
    !Number.isFinite(p.createdAtMs) ||
    !(p.reason === undefined || typeof p.reason === "string")
  ) {
    throw corrupt("gc pin", label);
  }
  return p as unknown as GcRootPin;
};

export const decodeVerifiedSnapshot = (
  raw: Uint8Array,
  expectedHash: string,
  cid: string
): StoredSnapshot => {
  let text: string;
  try {
    text = utf8Dec.decode(raw);
  } catch (error) {
    throw new StoreError(
      `Corrupt snapshot UTF-8 for commit "${cid}": ${error instanceof Error ? error.message : String(error)}`,
      "CORRUPT_DATA"
    );
  }
  if (sha256Hex(text) !== expectedHash) {
    throw new StoreError(
      `Snapshot hash mismatch for commit "${cid}".`,
      "CORRUPT_DATA"
    );
  }
  const p = decodeJsonBytes<unknown>(raw, `snapshot "${expectedHash}"`);
  if (
    !isPlainObj(p) ||
    p.format !== "lion-snapshot-v2" ||
    p.program === undefined
  ) {
    throw corrupt("snapshot envelope", `commit "${cid}"`);
  }
  return p as unknown as StoredSnapshot;
};

/** Durable GC root pin registry backed by an `ObjectStore`. */
export class GcRootsStore {
  private readonly nowFn: () => number;

  private readonly prefix: string;

  private readonly store: ObjectStore;

  constructor(store: ObjectStore, prefix = "", now: () => number = Date.now) {
    this.store = store;
    this.prefix = normalizePrefix(prefix);
    this.nowFn = now;
  }

  private pinKey(name: string): string {
    return `${this.prefix}gc/roots/${validatePinName(name)}.json`;
  }

  async pin(
    name: string,
    commitId: string,
    opts?: { readonly reason?: string }
  ): Promise<GcRootPin> {
    const cleanName = validatePinName(name);
    const pin: GcRootPin = {
      commitId,
      createdAtMs: this.nowFn(),
      name: cleanName,
      ...(opts?.reason === undefined ? {} : { reason: opts.reason }),
    };
    await this.store.put(this.pinKey(cleanName), encodeJsonBytes(pin));
    return pin;
  }

  async unpin(name: string): Promise<void> {
    await this.store.delete(this.pinKey(name));
  }

  async get(name: string): Promise<GcRootPin | undefined> {
    const raw = await this.store.get(this.pinKey(name));
    return raw === undefined
      ? undefined
      : decodeGcRootPin(raw, `gc pin "${name}"`);
  }

  async list(): Promise<readonly GcRootPin[]> {
    const keys = await this.store.list(`${this.prefix}gc/roots/`);
    const pins: GcRootPin[] = [];
    for (const key of keys) {
      if (!key.endsWith(".json")) {
        continue;
      }
      const raw = await this.store.get(key);
      if (raw !== undefined) {
        pins.push(decodeGcRootPin(raw, key));
      }
    }
    return pins.sort((a, b) => keyCmp(a.name, b.name));
  }
}

/** Walks the commit history DAG starting at `startCid` in breadth-first order. */
export const walkCommitLog = async (
  startCid: string,
  getCommit: (cid: string) => Promise<CommitRecord | undefined>,
  limit = Number.POSITIVE_INFINITY
): Promise<readonly CommitRecord[]> => {
  const seen = new Set<string>();
  const queue: string[] = [startCid];
  const out: CommitRecord[] = [];
  while (queue.length > 0 && out.length < limit) {
    const cid = queue.shift() as string;
    if (seen.has(cid)) {
      continue;
    }
    seen.add(cid);
    const rec = await getCommit(cid);
    if (rec === undefined) {
      continue;
    }
    out.push(rec);
    for (const p of rec.parents) {
      if (!seen.has(p)) {
        queue.push(p);
      }
    }
  }
  return out;
};

/** Computes the closest common ancestor commit ID across two commit DAG lineages. */
export const findLowestCommonAncestor = async (
  cidA: string,
  cidB: string,
  getCommit: (cid: string) => Promise<CommitRecord | undefined>
): Promise<string | null> => {
  const ancestorsA = new Set<string>();
  const queueA = [cidA];
  while (queueA.length > 0) {
    const cur = queueA.shift() as string;
    if (ancestorsA.has(cur)) {
      continue;
    }
    ancestorsA.add(cur);
    const rec = await getCommit(cur);
    if (rec !== undefined) {
      queueA.push(...rec.parents);
    }
  }
  const visitedB = new Set<string>();
  const queueB = [cidB];
  while (queueB.length > 0) {
    const cur = queueB.shift() as string;
    if (visitedB.has(cur)) {
      continue;
    }
    visitedB.add(cur);
    if (ancestorsA.has(cur)) {
      return cur;
    }
    const rec = await getCommit(cur);
    if (rec !== undefined) {
      queueB.push(...rec.parents);
    }
  }
  return null;
};

/** Verifies commit-chain CID hashes and (when `deep`) snapshot hashes + Prolly Merkle roots. */
export const auditCommitDag = async (
  objectStore: ObjectStore,
  prefix: string,
  headCommitId: string,
  deep: boolean
): Promise<CommitAuditReport> => {
  const issues: CommitAuditIssue[] = [];
  const visitedCommits = new Set<string>();
  const checkedSnapshots = new Map<string, string | null>();
  const queue = [headCommitId];

  while (queue.length > 0) {
    const cid = queue.shift() as string;
    if (visitedCommits.has(cid)) {
      continue;
    }
    visitedCommits.add(cid);
    let raw: Uint8Array | undefined;
    try {
      raw = await objectStore.get(
        `${prefix}commits/${normalizeObjectKey(cid)}.json`
      );
    } catch (error) {
      issues.push({
        commitId: cid,
        kind: "CID_MISMATCH",
        message: `Invalid commit id "${cid}": ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    if (raw === undefined) {
      issues.push({
        commitId: cid,
        kind: "MISSING_COMMIT",
        message: `Missing commit object "${cid}".`,
      });
      continue;
    }
    let record: CommitRecord;
    try {
      const parsed = decodeJsonBytes<unknown>(raw, `commit "${cid}"`);
      if (
        parsed === null ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        typeof (parsed as Partial<CommitRecord>).commitId !== "string" ||
        typeof (parsed as Partial<CommitRecord>).snapshotHash !== "string" ||
        typeof (parsed as Partial<CommitRecord>).merkleRoot !== "string" ||
        !Array.isArray((parsed as Partial<CommitRecord>).parents) ||
        !(parsed as CommitRecord).parents.every((p) => typeof p === "string")
      ) {
        throw new Error("Missing or invalid required commit fields");
      }
      record = parsed as CommitRecord;
    } catch (error) {
      issues.push({
        commitId: cid,
        kind: "CID_MISMATCH",
        message: `Unparseable commit "${cid}": ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    const { commitId: storedCid, ...rest } = record;
    if (storedCid !== cid || computeCommitId(rest) !== cid) {
      issues.push({
        commitId: cid,
        kind: "CID_MISMATCH",
        message: `Commit "${cid}" hash does not match its content.`,
      });
    }
    for (const parent of record.parents) {
      if (!visitedCommits.has(parent)) {
        queue.push(parent);
      }
    }
    if (!deep) {
      continue;
    }
    if (checkedSnapshots.has(record.snapshotHash)) {
      const cachedMerkle = checkedSnapshots.get(record.snapshotHash);
      if (
        cachedMerkle !== null &&
        cachedMerkle !== undefined &&
        cachedMerkle !== record.merkleRoot
      ) {
        issues.push({
          commitId: cid,
          kind: "MERKLE_ROOT_MISMATCH",
          message: `Prolly Merkle root mismatch: expected ${record.merkleRoot}, got ${cachedMerkle}.`,
        });
      }
      continue;
    }
    checkedSnapshots.set(record.snapshotHash, null);
    let snapRaw: Uint8Array | undefined;
    try {
      snapRaw = await objectStore.get(
        `${prefix}snapshots/${normalizeObjectKey(record.snapshotHash)}.json`
      );
    } catch (error) {
      issues.push({
        commitId: cid,
        kind: "SNAPSHOT_CORRUPT",
        message: `Invalid snapshot hash "${record.snapshotHash}": ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    if (snapRaw === undefined) {
      issues.push({
        commitId: cid,
        kind: "MISSING_SNAPSHOT",
        message: `Missing snapshot "${record.snapshotHash}".`,
      });
      continue;
    }
    try {
      const snapText = utf8Dec.decode(snapRaw);
      if (sha256Hex(snapText) !== record.snapshotHash) {
        issues.push({
          commitId: cid,
          kind: "SNAPSHOT_HASH_MISMATCH",
          message: `Snapshot "${record.snapshotHash}" SHA-256 hash mismatch.`,
        });
        continue;
      }
      const snapObj = JSON.parse(snapText) as Partial<StoredSnapshot> | null;
      if (
        snapObj === null ||
        typeof snapObj !== "object" ||
        Array.isArray(snapObj) ||
        snapObj.format !== "lion-snapshot-v2" ||
        snapObj.program === undefined
      ) {
        issues.push({
          commitId: cid,
          kind: "SNAPSHOT_CORRUPT",
          message: "Snapshot missing lion-snapshot-v2 format envelope.",
        });
        continue;
      }
      const loaded = loadDatabase(snapObj.program);
      if (loaded.tag !== "ok") {
        issues.push({
          commitId: cid,
          kind: "SNAPSHOT_CORRUPT",
          message: `Snapshot program failed to load: ${formatOutcomeFailure(loaded)}`,
        });
        continue;
      }
      const actualMerkle = computeDbMerkleRoot(loaded.value);
      checkedSnapshots.set(record.snapshotHash, actualMerkle);
      if (actualMerkle !== record.merkleRoot) {
        issues.push({
          commitId: cid,
          kind: "MERKLE_ROOT_MISMATCH",
          message: `Prolly Merkle root mismatch: expected ${record.merkleRoot}, got ${actualMerkle}.`,
        });
      }
    } catch (error) {
      issues.push({
        commitId: cid,
        kind: "SNAPSHOT_CORRUPT",
        message: `Snapshot invalid: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  return {
    checkedCommits: visitedCommits.size,
    checkedSnapshots: checkedSnapshots.size,
    deep,
    headCommitId,
    issues,
    ok: issues.length === 0,
  };
};

/** Marks commits reachable from live branches, durable pins, and `pinnedRoots` and sweeps unreachable objects. */
export const sweepDistributedStore = async (
  objectStore: ObjectStore,
  prefix: string,
  branches: readonly BranchRef[],
  gcRoots: GcRootsStore,
  getCommit: (cid: string) => Promise<CommitRecord | undefined>,
  opts: GcOptions = {}
): Promise<GcResult> => {
  const dryRun = opts.dryRun ?? false;
  const maxDepth = opts.maxHistoryDepth ?? Number.POSITIVE_INFINITY;
  const pins = await gcRoots.list();
  const liveBranchEpochs = new Map<string, number>();
  const roots: string[] = [
    ...pins.map((p) => p.commitId),
    ...(opts.pinnedRoots ?? []),
  ];
  for (const b of branches) {
    liveBranchEpochs.set(encodeURIComponent(b.branch), b.epoch);
    if (b.headCommitId !== null) {
      roots.push(b.headCommitId);
    }
  }

  const keepCommits = new Set<string>();
  const keepSnapshots = new Set<string>();
  const bestDepth = new Map<string, number>();
  const queue: [string, number][] = roots.map((r) => [r, 0]);
  while (queue.length > 0) {
    const [cid, depth] = queue.shift() as [string, number];
    const prev = bestDepth.get(cid);
    if (depth > maxDepth || (prev !== undefined && prev <= depth)) {
      continue;
    }
    bestDepth.set(cid, depth);
    const rec = await getCommit(cid);
    if (rec === undefined) {
      continue;
    }
    keepCommits.add(cid);
    keepSnapshots.add(rec.snapshotHash);
    if (depth < maxDepth) {
      for (const parent of rec.parents) {
        queue.push([parent, depth + 1]);
      }
    }
  }

  const sweep = async (
    dirPrefix: string,
    keep: ReadonlySet<string>
  ): Promise<readonly string[]> => {
    const removed: string[] = [];
    for (const key of await objectStore.list(dirPrefix)) {
      if (!key.endsWith(".json")) {
        continue;
      }
      const id = key.slice(dirPrefix.length, -5);
      if (!keep.has(id)) {
        removed.push(id);
        if (!dryRun) {
          await objectStore.delete(key);
        }
      }
    }
    return removed.sort(keyCmp);
  };

  const deletedCommits = await sweep(`${prefix}commits/`, keepCommits);
  const deletedSnapshots = await sweep(`${prefix}snapshots/`, keepSnapshots);
  const epochsPrefix = `${prefix}refs/epochs/`;
  const deletedEpochRefs: string[] = [];
  for (const key of await objectStore.list(epochsPrefix)) {
    if (!key.endsWith(".json")) {
      continue;
    }
    const rel = key.slice(epochsPrefix.length, -5);
    const slash = rel.indexOf("/");
    if (slash < 0) {
      continue;
    }
    const liveEpoch = liveBranchEpochs.get(rel.slice(0, slash));
    const epochNum = Number.parseInt(rel.slice(slash + 1), 10);
    if (liveEpoch === undefined || epochNum < liveEpoch) {
      deletedEpochRefs.push(key);
      if (!dryRun) {
        await objectStore.delete(key);
      }
    }
  }

  return {
    deletedCommits,
    deletedEpochRefs: deletedEpochRefs.sort(keyCmp),
    deletedSnapshots,
    dryRun,
    keptCommits: keepCommits.size,
    keptSnapshots: keepSnapshots.size,
  };
};
