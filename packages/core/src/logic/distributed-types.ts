/**
 * Canonical types and deterministic SHA-256 commit hashing for Lion's Distributed Index Space (DIS).
 */

import { Effect, Result } from "effect";
import type { LogicError } from "@/errors/evaluation";
import { isValidTimeWindow } from "@/logic/bitemporal-kernel";
import { dbApiError } from "@/logic/datomic";
import { isCommitPublishOrdered } from "@/logic/distributed-kernel";
import { canonicalSortedJson } from "@/logic/envelope";
import type { ObjectStore } from "@/logic/object-store";
import {
  type BlockStore,
  hashProllyNode,
  type ProllyDiff,
  type ProllyNode,
  type ProllyOptions,
  type ProllyRoot,
} from "@/logic/prolly";
import { isValidProllyNodeShape } from "@/logic/prolly-store";
import { sha256Utf8 } from "@/modules/lib/encoding";

export interface CommitPayload {
  readonly branch: string;
  /** Optional inline fused root ProllyNodes (`hash -> ProllyNode`) saving cold-open root GETs on high-RTT object stores. */
  readonly fusedRoots?: Readonly<Record<string, ProllyNode>>;
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly parents: readonly string[];
  readonly relationRoots: Readonly<Record<string, ProllyRoot>>;
  readonly schemaHash: string;
  readonly secondaryDigests?: Readonly<Record<string, string>>;
  readonly structureRoot: ProllyRoot;
  readonly timestampMs: number;
  readonly tx: number;
  readonly validFrom?: number;
  readonly validTo?: number;
  readonly version: 2;
}

export interface CommitRecord extends CommitPayload {
  readonly commitId: string;
}

export interface BranchHeadRecord {
  readonly branch: string;
  readonly commitId: string;
  readonly seq: number;
  readonly updatedAtMs: number;
}

export interface BranchRegistryRecord {
  readonly branches: Readonly<Record<string, string>>;
  readonly branchSeqs?: Readonly<Record<string, number>>;
  readonly generation: number;
  readonly updatedAtMs: number;
}

export interface RelationCommitDiff {
  readonly added: readonly (readonly unknown[])[];
  readonly relation: string;
  readonly removed: readonly (readonly unknown[])[];
  readonly skippedUnchanged: boolean;
}

export interface CommitDiffReport {
  readonly fromCommitId: string;
  readonly relations: readonly RelationCommitDiff[];
  readonly structureDiff: ProllyDiff;
  readonly toCommitId: string;
}

export type AuditOutcome = "broken-chain" | "corrupt" | "missing" | "ok";

export interface AuditIssue {
  readonly detail: string;
  readonly hash: string;
  readonly kind:
    | "broken-link"
    | "corrupt-block"
    | "corrupt-commit"
    | "missing-block"
    | "missing-commit";
}

export interface CommitAuditReport {
  readonly checkedBlocks: number;
  readonly checkedCommits: number;
  readonly deep: boolean;
  readonly issues: readonly AuditIssue[];
  readonly outcome: AuditOutcome;
  readonly rootCommitId: string;
}

export interface DisCommitOptions {
  readonly branch?: string;
  /** When false, omits parent pointers (commit-graph opt-out for minimal write amplification). */
  readonly commitGraph?: boolean;
  /** When true, inlines root `ProllyNode`s into `CommitRecord.fusedRoots` saving cold-open root GETs. */
  readonly fuseRoots?: boolean;
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly parents?: readonly string[];
  readonly validFrom?: number;
  readonly validTo?: number;
}

export interface MergeBranchOptions {
  readonly allowCoordinated?: boolean;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface MergeBranchResult {
  readonly calmConfluent: boolean;
  readonly commit: CommitRecord;
  readonly lcaCommitId: string | undefined;
  readonly mergedRelations: readonly string[];
}

export interface DistributedStoreOptions {
  /** Bounded L1 block cache size (default 1024 blocks). */
  readonly cacheMaxBlocks?: number;
  /** Default commit-graph persistence (set false to omit parent chain). */
  readonly commitGraph?: boolean;
  /** Default inline root fusion into `CommitRecord.fusedRoots`. */
  readonly fuseRoots?: boolean;
  /** Optional object-store key prefix (e.g. `"dis/"`). */
  readonly prefix?: string;
  /** Prolly chunking options shared across all commits. */
  readonly prollyOptions?: ProllyOptions;
}

export const padDisSeq = (seq: number): string =>
  String(Math.max(0, Math.floor(seq))).padStart(16, "0");

export const normalizeDisPrefix = (prefix: string): string => {
  if (prefix === "") {
    return "";
  }
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
};

const FORBIDDEN_BRANCH_NAMES = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export const isValidBranchName = (branch: string): boolean =>
  branch.length > 0 &&
  !FORBIDDEN_BRANCH_NAMES.has(branch) &&
  !branch.startsWith("/") &&
  !branch.endsWith("/") &&
  !branch.split("/").some((seg) => seg === "" || seg === "." || seg === "..");

export const ownBranchHead = (
  branches: Readonly<Record<string, string>>,
  branch: string
): string | undefined =>
  Object.hasOwn(branches, branch) ? branches[branch] : undefined;

export const ownBranchSeq = (
  branchSeqs: Readonly<Record<string, number>> | undefined,
  branch: string
): number =>
  branchSeqs !== undefined && Object.hasOwn(branchSeqs, branch)
    ? (branchSeqs[branch] ?? 0)
    : 0;

/** Computes the deterministic SHA-256 content-addressed `commitId` over canonical sorted JSON of `payload`. */
export const computeCommitId = (payload: CommitPayload): string =>
  sha256Utf8(canonicalSortedJson(payload));

/** Strips `commitId` from `record` and verifies that its recomputed SHA-256 matches `record.commitId` AND every inline fused root is structurally valid and matches its content hash. */
export const verifyCommitRecordHash = (record: CommitRecord): boolean => {
  const { commitId, ...payload } = record;
  if (computeCommitId(payload) !== commitId) {
    return false;
  }
  if (record.fusedRoots !== undefined) {
    if (
      typeof record.fusedRoots !== "object" ||
      record.fusedRoots === null ||
      Array.isArray(record.fusedRoots)
    ) {
      return false;
    }
    for (const [hash, node] of Object.entries(record.fusedRoots)) {
      if (!isValidProllyNodeShape(node) || hashProllyNode(node) !== hash) {
        return false;
      }
    }
  }
  return true;
};

const jsonEncoder = new TextEncoder();

export const encodeDisJsonBytes = (value: unknown): Uint8Array =>
  jsonEncoder.encode(JSON.stringify(value));

export const validateDisCommitOptions = (
  branch: string,
  options: DisCommitOptions
): Effect.Effect<void, LogicError> => {
  if (!isValidBranchName(branch)) {
    return dbApiError("dis/commit", "invalid branch name", branch);
  }
  if (
    options.validFrom !== undefined &&
    options.validTo !== undefined &&
    !isValidTimeWindow(options.validFrom, options.validTo)
  ) {
    return dbApiError(
      "bitemporal",
      "invalid valid-time window",
      `validFrom (${options.validFrom}) must be strictly less than validTo (${options.validTo})`
    );
  }
  return Effect.void;
};

/** Enforces the verified values-before-pointer publish barrier and persists `record` atomically. */
export const persistDisCommitRecord = (
  objectStore: ObjectStore,
  blockStore: BlockStore,
  commitPath: string,
  record: CommitRecord
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    const rootHashes = [
      record.structureRoot.hash,
      ...Object.values(record.relationRoots).map((r) => r.hash),
    ];
    const blocksReady = (yield* Effect.forEach(rootHashes, (h) =>
      blockStore.has(h)
    )).every(Boolean);
    if (!isCommitPublishOrdered(blocksReady, true, false)) {
      return yield* dbApiError(
        "dis/commit",
        "publish barrier violated",
        record.commitId
      );
    }
    const commitPut = yield* Effect.result(
      objectStore.putIfNotExists(commitPath, encodeDisJsonBytes(record))
    );
    if (
      Result.isFailure(commitPut) &&
      commitPut.failure._tag !== "ConflictError"
    ) {
      return yield* Effect.fail(commitPut.failure);
    }
    const commitStored = (yield* objectStore.get(commitPath)) !== undefined;
    if (!isCommitPublishOrdered(blocksReady, commitStored, true)) {
      return yield* dbApiError(
        "dis/commit",
        "publish barrier violated",
        record.branch
      );
    }
  });
