/**
 * Pure DIS commit encoding, incremental per-relation Prolly updates, O(delta) commit diffing, 3-way CALM-aware branch merging, and two-layer Merkle auditing helpers.
 */

import { Effect, Result } from "effect";
import { errorMessage, type LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { decodeWire } from "@/evaluation/wire";
import { analyzeCalm } from "@/logic/calm-analysis";
import type { LogicDatabase } from "@/logic/database";
import { dbApiError } from "@/logic/datomic";
import { classifyAuditOutcome } from "@/logic/distributed-kernel";
import {
  decodeProllyTuple,
  encodeProllyTupleKey,
} from "@/logic/distributed-rows";
import {
  type AuditIssue,
  type AuditOutcome,
  type CommitAuditReport,
  type CommitDiffReport,
  type CommitPayload,
  type CommitRecord,
  type DisCommitOptions,
  type MergeBranchOptions,
  type MergeBranchResult,
  ownBranchHead,
  type RelationCommitDiff,
  verifyCommitRecordHash,
} from "@/logic/distributed-types";
import { canonicalWireJson } from "@/logic/envelope";
import type { Tuple } from "@/logic/model";
import { type ObjectStore, readJsonObject } from "@/logic/object-store";
import {
  applyProllyMutations,
  type BlockStore,
  buildProllyTree,
  diffProllyTrees,
  type ProllyEntry,
  type ProllyMutation,
  type ProllyNode,
  type ProllyOptions,
  type ProllyRoot,
  prollyOpError,
  readProllyEntries,
  verifyProllyBlock,
} from "@/logic/prolly";
import { databaseSnapshotParts, snapshotWriter } from "@/logic/snapshot";
import { write } from "@/logic/terms";
import { sha256Utf8 } from "@/modules/lib/encoding";
import type { EvaluationError } from "@/types/evaluation";

export interface DisOpsHost {
  readonly blockStore: BlockStore;
  readonly commit: (
    database: LogicDatabase,
    options?: DisCommitOptions
  ) => Effect.Effect<CommitRecord, LogicError>;
  readonly commitAsDb: (
    commitId: string,
    environment?: Record<string, unknown>
  ) => Effect.Effect<LogicDatabase, EvaluationError>;
  readonly commitPath: (commitId: string) => string;
  readonly findLca: (
    commitA: string,
    commitB: string
  ) => Effect.Effect<string | undefined, LogicError>;
  readonly objectStore: ObjectStore;
  readonly rawBlockStore: BlockStore;
  readonly readBranchRegistry: () => Effect.Effect<
    { readonly branches: Readonly<Record<string, string>> },
    LogicError
  >;
  readonly resolveRef: (ref: string) => Effect.Effect<CommitRecord, LogicError>;
}

export const collectFusedRootsImpl = (
  blockStore: BlockStore,
  structureRoot: ProllyRoot,
  relationRoots: Readonly<Record<string, ProllyRoot>>,
  enabled: boolean
): Effect.Effect<
  Readonly<Record<string, ProllyNode>> | undefined,
  LogicError
> => {
  if (!enabled) {
    return Effect.succeed(undefined);
  }
  return Effect.gen(function* () {
    const fused: Record<string, ProllyNode> = {};
    const hashes = [
      structureRoot.hash,
      ...Object.values(relationRoots).map((r) => r.hash),
    ];
    for (const h of hashes) {
      const node = yield* blockStore.get(h);
      if (node !== undefined) {
        fused[h] = node;
      }
    }
    return fused;
  });
};

export const buildCommitPayloadImpl = (
  branch: string,
  parents: readonly string[],
  structureRoot: ProllyRoot,
  relationRoots: Readonly<Record<string, ProllyRoot>>,
  fusedRoots: Readonly<Record<string, ProllyNode>> | undefined,
  database: LogicDatabase,
  parentTx: number,
  options: DisCommitOptions
): CommitPayload => {
  const secondaryDigests =
    database.secondaryIndexes.size > 0
      ? database.secondaryIndexes.digests()
      : undefined;
  return {
    branch,
    ...(fusedRoots === undefined ? {} : { fusedRoots }),
    ...(options.meta === undefined ? {} : { meta: options.meta }),
    parents,
    relationRoots,
    schemaHash: sha256Utf8(structureRoot.hash),
    ...(secondaryDigests === undefined ? {} : { secondaryDigests }),
    structureRoot,
    timestampMs: Date.now(),
    tx: parentTx + 1,
    ...(options.validFrom === undefined
      ? {}
      : { validFrom: options.validFrom }),
    ...(options.validTo === undefined ? {} : { validTo: options.validTo }),
    version: 2,
  };
};

export const encodeStructureEntries = (
  database: LogicDatabase
): Effect.Effect<readonly ProllyEntry[], LogicError> =>
  Effect.try({
    catch: (error) => prollyOpError("encode", errorMessage(error)),
    try: () => {
      const written = snapshotWriter(database, {}, () => {
        throw prollyOpError("encode", "opaque value");
      });
      const goal = (item: unknown) => write(item, written);
      const parts = databaseSnapshotParts(database, goal);
      const out: ProllyEntry[] = [];
      for (const rel of parts.relations) {
        out.push({
          key: `${rel.custom ? "2z:rel:" : "0:rel:"}${rel.name}`,
          value: canonicalWireJson(rel.form),
        });
      }
      for (const { form, group } of parts.schemas) {
        out.push({
          key: `1:schema:${group.join(",")}`,
          value: canonicalWireJson(form),
        });
      }
      for (const { form, name } of parts.definitions) {
        out.push({ key: `2:def:${name}`, value: canonicalWireJson(form) });
      }
      for (const rule of parts.rules) {
        const encoded = canonicalWireJson(rule);
        out.push({ key: `3:rule:${encoded}`, value: encoded });
      }
      for (const invariant of parts.invariants) {
        const encoded = canonicalWireJson(invariant);
        out.push({ key: `5:inv:${encoded}`, value: encoded });
      }
      return out;
    },
  });

const encodeRelationEntries = (
  database: LogicDatabase,
  relationName: string
): Effect.Effect<readonly ProllyEntry[], LogicError> =>
  Effect.try({
    catch: (error) => prollyOpError("encode", errorMessage(error)),
    try: () => {
      const rows = database.facts.get(relationName);
      const out: ProllyEntry[] = [];
      if (rows !== undefined) {
        for (const tuple of rows.values()) {
          out.push({
            key: encodeProllyTupleKey(tuple),
            value: canonicalWireJson(tuple),
          });
        }
      }
      return out;
    },
  });

export const buildRelationRootIncremental = (
  database: LogicDatabase,
  relationName: string,
  parentRoot: ProllyRoot | undefined,
  blockStore: BlockStore,
  prollyOptions: ProllyOptions
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    const entries = yield* encodeRelationEntries(database, relationName);
    if (parentRoot === undefined) {
      return yield* buildProllyTree(entries, blockStore, prollyOptions);
    }
    const existing = yield* readProllyEntries(parentRoot, blockStore);
    const oldMap = new Map(existing.map((e) => [e.key, e.value]));
    const newMap = new Map(entries.map((e) => [e.key, e.value]));
    const mutations: ProllyMutation[] = [];
    for (const [k, v] of newMap) {
      if (oldMap.get(k) !== v) {
        mutations.push({ key: k, value: v });
      }
    }
    for (const k of oldMap.keys()) {
      if (!newMap.has(k)) {
        mutations.push({ key: k, value: undefined });
      }
    }
    if (mutations.length === 0) {
      return parentRoot;
    }
    return yield* applyProllyMutations(
      parentRoot,
      mutations,
      blockStore,
      prollyOptions
    );
  });

const decodeDiffTuples = (
  entries: readonly ProllyEntry[]
): Effect.Effect<readonly Tuple[], LogicError> =>
  Effect.forEach(entries, (entry) => decodeProllyTuple(entry));

const diffSingleRelation = (
  rel: string,
  rA: ProllyRoot | undefined,
  rB: ProllyRoot | undefined,
  blockStore: BlockStore
): Effect.Effect<RelationCommitDiff, LogicError> =>
  Effect.gen(function* () {
    if (rA !== undefined && rB !== undefined && rA.hash === rB.hash) {
      return { added: [], relation: rel, removed: [], skippedUnchanged: true };
    }
    if (rA === undefined && rB !== undefined) {
      const allB = yield* readProllyEntries(rB, blockStore);
      return {
        added: yield* decodeDiffTuples(allB),
        relation: rel,
        removed: [],
        skippedUnchanged: false,
      };
    }
    if (rA !== undefined && rB === undefined) {
      const allA = yield* readProllyEntries(rA, blockStore);
      return {
        added: [],
        relation: rel,
        removed: yield* decodeDiffTuples(allA),
        skippedUnchanged: false,
      };
    }
    const d = yield* diffProllyTrees(
      rA as ProllyRoot,
      rB as ProllyRoot,
      blockStore
    );
    const addedEntries = [
      ...d.added,
      ...d.updated.map((u) => ({ key: u.key, value: u.after })),
    ];
    const removedEntries = [
      ...d.removed,
      ...d.updated.map((u) => ({ key: u.key, value: u.before })),
    ];
    return {
      added: yield* decodeDiffTuples(addedEntries),
      relation: rel,
      removed: yield* decodeDiffTuples(removedEntries),
      skippedUnchanged: false,
    };
  });

export const diffCommitsImpl = (
  host: DisOpsHost,
  fromCommitId: string,
  toCommitId: string
): Effect.Effect<CommitDiffReport, LogicError> =>
  Effect.gen(function* () {
    const fromC = yield* host.resolveRef(fromCommitId);
    const toC = yield* host.resolveRef(toCommitId);
    const structureDiff = yield* diffProllyTrees(
      fromC.structureRoot,
      toC.structureRoot,
      host.blockStore
    );
    const allRels = new Set([
      ...Object.keys(fromC.relationRoots),
      ...Object.keys(toC.relationRoots),
    ]);
    const relations: RelationCommitDiff[] = [];
    for (const rel of [...allRels].sort()) {
      relations.push(
        yield* diffSingleRelation(
          rel,
          fromC.relationRoots[rel],
          toC.relationRoots[rel],
          host.blockStore
        )
      );
    }
    return {
      fromCommitId: fromC.commitId,
      relations,
      structureDiff,
      toCommitId: toC.commitId,
    };
  });

export const mergeBranchImpl = (
  host: DisOpsHost,
  sourceBranch: string,
  targetBranch: string,
  environment: Record<string, unknown>,
  options: MergeBranchOptions
): Effect.Effect<MergeBranchResult, EvaluationError> =>
  Effect.gen(function* () {
    const sourceCommit = yield* host.resolveRef(sourceBranch);
    const targetCommit = yield* host.resolveRef(targetBranch);
    const lcaId = yield* host.findLca(
      sourceCommit.commitId,
      targetCommit.commitId
    );
    const diff = yield* diffCommitsImpl(
      host,
      lcaId ?? targetCommit.commitId,
      sourceCommit.commitId
    );
    const targetDb = yield* host.commitAsDb(targetCommit.commitId, environment);
    const calm = analyzeCalm(targetDb);
    const hasCoordinatedDelta = diff.relations.some(
      (r) =>
        r.removed.length > 0 ||
        (r.added.length > 0 &&
          !calm.confluentRelations.includes(r.relation) &&
          calm.coordinatedRelations.includes(r.relation))
    );
    if (hasCoordinatedDelta && !options.allowCoordinated) {
      return yield* dbApiError(
        "dis/merge",
        "non-confluent merge requires coordination",
        `${sourceBranch} -> ${targetBranch}`
      );
    }
    for (const entry of diff.structureDiff.added) {
      const parsed = yield* Effect.try({
        catch: (error) => prollyOpError("decode", errorMessage(error)),
        try: () => JSON.parse(entry.value) as unknown,
      });
      const form = yield* decodeWire(parsed);
      yield* run(form, environment, { database: targetDb });
    }
    const written = snapshotWriter(targetDb, {}, () => {
      throw prollyOpError("encode", "opaque value");
    });
    const encodeTupleAtom = (rel: string, tuple: Tuple) => [
      rel,
      ...tuple.map((item) => write(item, written)),
    ];
    const mergedRelations: string[] = [];
    for (const relDiff of diff.relations) {
      if (relDiff.added.length === 0 && relDiff.removed.length === 0) {
        continue;
      }
      mergedRelations.push(relDiff.relation);
      if (relDiff.removed.length > 0) {
        yield* run(
          [
            "retract",
            ...relDiff.removed.map((t) => encodeTupleAtom(relDiff.relation, t)),
          ],
          environment,
          { database: targetDb }
        );
      }
      if (relDiff.added.length > 0) {
        yield* run(
          [
            "fact",
            ...relDiff.added.map((t) => encodeTupleAtom(relDiff.relation, t)),
          ],
          environment,
          { database: targetDb }
        );
      }
    }
    const mergeCommit = yield* host.commit(targetDb, {
      branch: targetBranch,
      meta: {
        ...(options.meta ?? {}),
        mergeLca: lcaId ?? null,
        mergeSource: sourceBranch,
      },
      parents: [targetCommit.commitId, sourceCommit.commitId],
    });
    return {
      calmConfluent: !hasCoordinatedDelta,
      commit: mergeCommit,
      lcaCommitId: lcaId,
      mergedRelations,
    };
  });

const verifySubtreeBlocks = (
  hash: string,
  blockStore: BlockStore,
  visited: Set<string>,
  issues: AuditIssue[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (visited.has(hash)) {
      return;
    }
    visited.add(hash);
    const rawRes = yield* Effect.result(blockStore.get(hash));
    if (Result.isFailure(rawRes)) {
      issues.push({
        detail: rawRes.failure.message,
        hash,
        kind: "corrupt-block",
      });
      return;
    }
    const raw = rawRes.success;
    if (raw === undefined) {
      issues.push({
        detail: `missing Prolly block ${hash}`,
        hash,
        kind: "missing-block",
      });
      return;
    }
    const check = yield* Effect.result(verifyProllyBlock(hash, raw));
    if (Result.isFailure(check)) {
      issues.push({
        detail: check.failure.message,
        hash,
        kind: "corrupt-block",
      });
      return;
    }
    if (raw.kind === "internal") {
      for (const child of raw.children) {
        yield* verifySubtreeBlocks(child.hash, blockStore, visited, issues);
      }
    }
  });

const auditOneCommit = (
  host: DisOpsHost,
  cid: string,
  deep: boolean,
  visitedCommits: Set<string>,
  visitedBlocks: Set<string>,
  issues: AuditIssue[],
  queue: string[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    const rec = yield* readJsonObject<CommitRecord>(
      host.objectStore,
      host.commitPath(cid),
      `commit ${cid}`
    );
    if (rec === undefined) {
      issues.push({
        detail: `missing commit ${cid}`,
        hash: cid,
        kind: "missing-commit",
      });
      return;
    }
    if (!verifyCommitRecordHash(rec) || rec.commitId !== cid) {
      issues.push({
        detail: `commit hash mismatch for ${cid}`,
        hash: cid,
        kind: "corrupt-commit",
      });
    }
    if (deep) {
      yield* verifySubtreeBlocks(
        rec.structureRoot.hash,
        host.rawBlockStore,
        visitedBlocks,
        issues
      );
      for (const relRoot of Object.values(rec.relationRoots)) {
        yield* verifySubtreeBlocks(
          relRoot.hash,
          host.rawBlockStore,
          visitedBlocks,
          issues
        );
      }
    }
    for (const pid of rec.parents) {
      if (!visitedCommits.has(pid)) {
        queue.push(pid);
      }
    }
  });

export const verifyCommitChainImpl = (
  host: DisOpsHost,
  branchOrCommitId: string,
  deep: boolean
): Effect.Effect<CommitAuditReport, LogicError> =>
  Effect.gen(function* () {
    const reg = yield* host.readBranchRegistry();
    const rootCommitId =
      ownBranchHead(reg.branches, branchOrCommitId) ?? branchOrCommitId;
    const issues: AuditIssue[] = [];
    const visitedCommits = new Set<string>();
    const visitedBlocks = new Set<string>();
    const queue: string[] = [rootCommitId];
    while (queue.length > 0) {
      const cid = queue.shift() as string;
      if (visitedCommits.has(cid)) {
        continue;
      }
      visitedCommits.add(cid);
      yield* auditOneCommit(
        host,
        cid,
        deep,
        visitedCommits,
        visitedBlocks,
        issues,
        queue
      );
    }
    const missingCount = issues.filter(
      (i) => i.kind === "missing-block" || i.kind === "missing-commit"
    ).length;
    const corruptCount = issues.filter(
      (i) => i.kind === "corrupt-block" || i.kind === "corrupt-commit"
    ).length;
    const brokenCount = issues.filter((i) => i.kind === "broken-link").length;
    return {
      checkedBlocks: visitedBlocks.size,
      checkedCommits: visitedCommits.size,
      deep,
      issues,
      outcome: classifyAuditOutcome(
        missingCount,
        corruptCount,
        brokenCount
      ) as AuditOutcome,
      rootCommitId,
    };
  });
