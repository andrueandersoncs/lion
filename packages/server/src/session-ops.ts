/**
 * Durable commit, OCC/idempotency receipt persistence, monotonic delta merge,
 * replica sync, and branch lifecycle operations for `LionRuntimeSession`.
 */

import {
  type CapInterface,
  canonicalSortedJson,
  DatalogEngine,
  KernelState,
  type RuntimeVal,
  runEval,
  runIncomplete,
  sha256Hex,
  snapshotDatabase,
} from "@lionlang/core";
import {
  type CommitRecord,
  ConflictError,
  type DistributedStore,
} from "@lionlang/store/browser";
import { ApiError } from "./http-utils.ts";
import {
  applyMonotonicDeltaToDb,
  type BranchRuntimeState,
  type EvalReadOnlyOptions,
  forbiddenWriteError,
  type MonotonicDeltaPayload,
  outcomeToApiError,
  type SessionBranchArgs,
  type SessionCommitOptions,
  type SessionCommitReceipt,
  unknownBranchError,
} from "./session-helpers.ts";
import {
  assertCommitScopeDomain,
  assertStoreRefScope,
  assertWithinFactBudget,
  createSessionFuel,
  durationExceededError,
  loadCommitReceipt,
  mapFactBudgetError,
  receiptObjectKey,
  resolveScopedMetadata,
  scopedIdempotencyKey,
} from "./session-scope.ts";
import { encodeRuntimeVal, liftWireExpr, writeJsonObject } from "./wire.ts";

export interface SessionOpsContext {
  readonly applyCommittedBranchState: (
    branchName: string,
    db: DatalogEngine,
    commitId: string | null,
    epoch: number
  ) => void;
  readonly authToken: string | undefined;
  readonly baseEnv: ReadonlyMap<string, RuntimeVal>;
  readonly branchMap: Map<string, BranchRuntimeState>;
  readonly distributedStore: DistributedStore;
  readonly fuelBudget: number;
  readonly maxDurationMs: number | undefined;
  readonly maxFacts: number | undefined;
  readonly mode: "replica" | "writer";
  readonly notifyWatchers: (branch: BranchRuntimeState) => void;
  readonly readCaps: CapInterface;
  readonly readOnly: boolean;
  readonly requireBranch: (branchName?: string) => BranchRuntimeState;
  readonly scopeDomain: string | undefined;
  readonly writeCaps: CapInterface;
}

const TRAILING_SLASHES_RE = /\/+$/;

export const executeSessionEvalReadOnly = (
  ctx: SessionOpsContext,
  program: unknown,
  branchName?: string,
  options?: EvalReadOnlyOptions
): Record<string, unknown> => {
  const branch = ctx.requireBranch(branchName);
  const expr = liftWireExpr(program);
  const bounded = createSessionFuel(ctx.fuelBudget, ctx.maxDurationMs);
  branch.db.maxBaseFacts = ctx.maxFacts;
  const state = new KernelState({
    caps: ctx.readCaps,
    db: branch.db,
    fuel: bounded.fuel,
  });
  if (options?.incomplete === true) {
    const report = runIncomplete(expr, ctx.baseEnv, state);
    if (
      report.outcome.tag === "blocked" ||
      report.outcome.tag === "outOfFuel"
    ) {
      if (report.outcome.tag === "outOfFuel" && bounded.didExceedDuration()) {
        throw durationExceededError(ctx.maxDurationMs);
      }
      throw outcomeToApiError(report.outcome);
    }
    return {
      complete: report.complete,
      holes: report.holes,
      metrics: {
        fuelBudget: ctx.fuelBudget,
        fuelRemaining: state.fuel.remaining,
        fuelUsed: ctx.fuelBudget - state.fuel.remaining,
      },
      revision: branch.revision,
      ...(report.outcome.tag === "ok"
        ? { value: encodeRuntimeVal(report.outcome.value) }
        : {
            error:
              report.outcome.tag === "err"
                ? report.outcome.error
                : report.outcome.reason,
            value: null,
          }),
    };
  }
  const outcome = runEval(expr, ctx.baseEnv, state);
  if (outcome.tag !== "ok") {
    if (outcome.tag === "outOfFuel" && bounded.didExceedDuration()) {
      throw durationExceededError(ctx.maxDurationMs);
    }
    throw outcomeToApiError(outcome);
  }
  return {
    metrics: {
      fuelBudget: ctx.fuelBudget,
      fuelRemaining: state.fuel.remaining,
      fuelUsed: ctx.fuelBudget - state.fuel.remaining,
    },
    revision: branch.revision,
    value: encodeRuntimeVal(outcome.value),
  };
};

export const fetchPeerDelta = async (
  peerUrl: string,
  authToken: string | undefined,
  branchName?: string,
  fetchFn: typeof fetch = globalThis.fetch
): Promise<{
  readonly base: string;
  readonly delta: MonotonicDeltaPayload;
}> => {
  const base = peerUrl.replace(TRAILING_SLASHES_RE, "");
  const headers: Record<string, string> =
    authToken === undefined ? {} : { authorization: `Bearer ${authToken}` };
  const qs =
    branchName === undefined || branchName === "main"
      ? ""
      : `?branch=${encodeURIComponent(branchName)}`;
  const res = await fetchFn(`${base}/v1/delta${qs}`, { headers });
  if (!res.ok) {
    throw new ApiError({
      code: "bad_request",
      message: `Peer sync failed with HTTP ${res.status} ${res.statusText}.`,
    });
  }
  const payload = (await res.json()) as {
    readonly delta: MonotonicDeltaPayload;
  };
  return { base, delta: payload.delta };
};

export const hydrateSessionBranches = async (
  store: DistributedStore,
  branchMap: Map<string, BranchRuntimeState>,
  scopeDomain?: string,
  maxFacts?: number
): Promise<void> => {
  const refs = await store.listBranches();
  for (const ref of refs) {
    if (ref.headCommitId !== null && scopeDomain !== undefined) {
      assertCommitScopeDomain(
        scopeDomain,
        await store.getCommit(ref.headCommitId)
      );
    }
    const db =
      ref.headCommitId === null
        ? new DatalogEngine()
        : await store.loadSnapshot(ref.headCommitId);
    assertWithinFactBudget(db, maxFacts);
    db.maxBaseFacts = maxFacts;
    branchMap.set(ref.branch, {
      db,
      headCommitId: ref.headCommitId,
      name: ref.branch,
      receipts: new Map(),
      revision: ref.epoch,
      watchers: new Set(),
    });
  }
  if (!branchMap.has("main")) {
    const mainDb = new DatalogEngine();
    mainDb.maxBaseFacts = maxFacts;
    branchMap.set("main", {
      db: mainDb,
      headCommitId: null,
      name: "main",
      receipts: new Map(),
      revision: 0,
      watchers: new Set(),
    });
  }
};

export const executeSessionCommit = async (
  ctx: SessionOpsContext,
  program: unknown,
  options: SessionCommitOptions
): Promise<Record<string, unknown>> => {
  if (ctx.readOnly) {
    throw forbiddenWriteError("commit");
  }
  const branch = ctx.requireBranch(options.branch);
  const expr = liftWireExpr(program);
  const programHash = sha256Hex(canonicalSortedJson(expr));

  if (options.idempotencyKey !== undefined) {
    const existing = await loadCommitReceipt(
      ctx.distributedStore,
      branch,
      options.idempotencyKey,
      ctx.scopeDomain
    );
    if (existing !== undefined) {
      if (existing.programHash !== programHash) {
        throw new ConflictError(
          `Idempotency key "${options.idempotencyKey}" already used for a different program.`,
          { actual: programHash, expected: existing.programHash }
        );
      }
      return {
        changed: false,
        commitId: existing.commitId,
        deduplicated: true,
        merkleRoot: existing.merkleRoot,
        metrics: {
          fuelBudget: ctx.fuelBudget,
          fuelRemaining: ctx.fuelBudget,
          fuelUsed: 0,
        },
        revision: existing.revision,
        value: existing.value,
      };
    }
  }

  if (
    options.expectedRevision !== undefined &&
    options.expectedRevision !== branch.revision
  ) {
    throw new ConflictError(
      `OCC conflict on branch "${branch.name}": expected revision ${options.expectedRevision}, found ${branch.revision}.`,
      { actual: branch.revision, expected: options.expectedRevision }
    );
  }
  if (
    options.expectedParent !== undefined &&
    options.expectedParent !== branch.headCommitId
  ) {
    throw new ConflictError(
      `OCC conflict on branch "${branch.name}": expected parent ${String(options.expectedParent)}, found ${String(branch.headCommitId)}.`,
      {
        actual: branch.headCommitId ?? "null",
        expected: options.expectedParent ?? "null",
      }
    );
  }

  const metadata = resolveScopedMetadata(ctx.scopeDomain, options.meta);
  await assertStoreRefScope(ctx.distributedStore, ctx.scopeDomain, branch.name);
  const stagedDb = branch.db.clone();
  stagedDb.maxBaseFacts = ctx.maxFacts;
  const bounded = createSessionFuel(ctx.fuelBudget, ctx.maxDurationMs);
  const state = new KernelState({
    caps: ctx.writeCaps,
    db: stagedDb,
    fuel: bounded.fuel,
  });
  const outcome = runEval(expr, ctx.baseEnv, state);
  if (outcome.tag !== "ok") {
    if (outcome.tag === "outOfFuel" && bounded.didExceedDuration()) {
      throw durationExceededError(ctx.maxDurationMs);
    }
    throw outcomeToApiError(outcome);
  }
  assertWithinFactBudget(stagedDb, ctx.maxFacts);
  const encodedValue = encodeRuntimeVal(outcome.value);
  const metrics = {
    fuelBudget: ctx.fuelBudget,
    fuelRemaining: state.fuel.remaining,
    fuelUsed: ctx.fuelBudget - state.fuel.remaining,
  };
  const changed = stagedDb.version !== branch.db.version;

  let commitRecord: CommitRecord;
  let nextRevision: number;
  if (changed || branch.headCommitId === null) {
    const scopedIdem = scopedIdempotencyKey(
      ctx.scopeDomain,
      options.idempotencyKey
    );
    commitRecord = await ctx.distributedStore.commit(branch.name, stagedDb, {
      expectedParent: branch.headCommitId,
      ...(scopedIdem === undefined ? {} : { idempotencyKey: scopedIdem }),
      ...(options.message === undefined ? {} : { message: options.message }),
      ...(metadata === undefined ? {} : { metadata }),
    });
    const headRef = await ctx.distributedStore.getBranchHead(branch.name);
    nextRevision = headRef?.epoch ?? branch.revision + 1;
    branch.db = stagedDb;
    branch.headCommitId = commitRecord.commitId;
    branch.revision = nextRevision;
    ctx.notifyWatchers(branch);
  } else {
    const snap = snapshotDatabase(branch.db);
    nextRevision = branch.revision;
    commitRecord = {
      baseFactCount: snap.baseFactCount,
      branch: branch.name,
      commitId: branch.headCommitId,
      merkleRoot: snap.merkleRoot,
      parents: [],
      relations: snap.relations.map((r) => r.name),
      ruleCount: snap.ruleCount,
      snapshotHash: "",
      timestampMs: Date.now(),
    };
  }

  if (options.idempotencyKey !== undefined) {
    const receipt: SessionCommitReceipt = {
      commitId: commitRecord.commitId,
      found: true,
      idempotencyKey: options.idempotencyKey,
      merkleRoot: commitRecord.merkleRoot,
      programHash,
      revision: nextRevision,
      ...(ctx.scopeDomain === undefined
        ? {}
        : { scopeDomain: ctx.scopeDomain }),
      value: encodedValue,
    };
    branch.receipts.set(options.idempotencyKey, receipt);
    await writeJsonObject(
      ctx.distributedStore.objectStore,
      receiptObjectKey(
        ctx.distributedStore.prefix,
        branch.name,
        options.idempotencyKey,
        ctx.scopeDomain
      ),
      receipt
    );
  }

  return {
    changed,
    commitId: commitRecord.commitId,
    merkleRoot: commitRecord.merkleRoot,
    metrics,
    revision: nextRevision,
    value: encodedValue,
  };
};

export const executeSessionMergeDelta = async (
  ctx: SessionOpsContext,
  delta: MonotonicDeltaPayload,
  branchName?: string
): Promise<Record<string, unknown>> => {
  if (ctx.readOnly) {
    throw forbiddenWriteError("mergeDelta");
  }
  const branch = ctx.requireBranch(branchName);
  if (!branch.db.isCalmMonotone()) {
    throw new ApiError({
      code: "bad_request",
      message:
        "Cannot merge monotonic delta into a branch with non-monotone rules.",
    });
  }
  const staged = branch.db.clone();
  staged.maxBaseFacts = ctx.maxFacts;
  const { addedFacts, addedRelations } = applyMonotonicDeltaToDb(staged, delta);
  assertWithinFactBudget(staged, ctx.maxFacts);
  if (addedFacts === 0 && addedRelations === 0) {
    const snap = snapshotDatabase(branch.db);
    return {
      changed: false,
      mergedFacts: 0,
      merkleRoot: snap.merkleRoot,
      revision: branch.revision,
    };
  }
  const metadata = resolveScopedMetadata(ctx.scopeDomain, {
    source: "calm-delta",
  });
  await assertStoreRefScope(ctx.distributedStore, ctx.scopeDomain, branch.name);
  const record = await ctx.distributedStore.commit(branch.name, staged, {
    expectedParent: branch.headCommitId,
    message: "CALM monotonic delta merge",
    ...(metadata === undefined ? {} : { metadata }),
  });
  const headRef = await ctx.distributedStore.getBranchHead(branch.name);
  const nextRevision = headRef?.epoch ?? branch.revision + 1;
  branch.db = staged;
  branch.headCommitId = record.commitId;
  branch.revision = nextRevision;
  ctx.notifyWatchers(branch);
  return {
    changed: true,
    commitId: record.commitId,
    mergedFacts: addedFacts,
    merkleRoot: record.merkleRoot,
    revision: nextRevision,
  };
};

export const executeSessionSyncReplica = async (
  ctx: SessionOpsContext
): Promise<Record<string, unknown>> => {
  const mainBranch = ctx.requireBranch("main");
  const mainBefore = mainBranch.revision;
  const refs = await ctx.distributedStore.listBranches();
  const pending: {
    readonly branch: string;
    readonly db: DatalogEngine;
    readonly epoch: number;
    readonly headCommitId: string | null;
    readonly prevRev: number;
  }[] = [];
  for (const ref of refs) {
    const existing = ctx.branchMap.get(ref.branch);
    if (
      existing !== undefined &&
      existing.headCommitId === ref.headCommitId &&
      existing.revision === ref.epoch
    ) {
      continue;
    }
    if (ref.headCommitId !== null && ctx.scopeDomain !== undefined) {
      assertCommitScopeDomain(
        ctx.scopeDomain,
        await ctx.distributedStore.getCommit(ref.headCommitId)
      );
    }
    const db =
      ref.headCommitId === null
        ? new DatalogEngine()
        : await ctx.distributedStore.loadSnapshot(ref.headCommitId);
    assertWithinFactBudget(db, ctx.maxFacts);
    db.maxBaseFacts = ctx.maxFacts;
    pending.push({
      branch: ref.branch,
      db,
      epoch: ref.epoch,
      headCommitId: ref.headCommitId,
      prevRev: existing?.revision ?? 0,
    });
  }
  let applied = 0;
  for (const item of pending) {
    ctx.applyCommittedBranchState(
      item.branch,
      item.db,
      item.headCommitId,
      item.epoch
    );
    applied += Math.max(0, item.epoch - item.prevRev);
  }
  return {
    appliedEntries: applied,
    fromRevision: mainBefore,
    headCommitId: mainBranch.headCommitId,
    mode: ctx.mode,
    toRevision: mainBranch.revision,
  };
};

export const executeSessionManageBranch = async (
  ctx: SessionOpsContext,
  args: Exclude<SessionBranchArgs, { readonly action: "list" }>
): Promise<Record<string, unknown>> => {
  if (ctx.readOnly) {
    throw forbiddenWriteError(`branch:${args.action}`);
  }
  if (args.action === "fork") {
    const source = ctx.requireBranch(args.from ?? "main");
    const branchName = args.name ?? `branch-${ctx.branchMap.size}`;
    if (ctx.branchMap.has(branchName)) {
      throw new ConflictError(`Branch "${branchName}" already exists.`);
    }
    await assertStoreRefScope(
      ctx.distributedStore,
      ctx.scopeDomain,
      branchName
    );
    const created = await ctx.distributedStore.createBranch(
      branchName,
      source.headCommitId ?? undefined
    );
    ctx.branchMap.set(branchName, {
      db: source.db.clone(),
      headCommitId: created.headCommitId,
      name: branchName,
      receipts: new Map(),
      revision: created.epoch,
      watchers: new Set(),
    });
    return {
      baseRevision: source.revision,
      headCommitId: created.headCommitId,
      name: branchName,
      revision: created.epoch,
    };
  }
  if (args.action === "delete") {
    const name = args.name ?? "";
    if (name === "" || name === "main" || !ctx.branchMap.has(name)) {
      throw unknownBranchError(name);
    }
    await assertStoreRefScope(ctx.distributedStore, ctx.scopeDomain, name);
    await ctx.distributedStore.deleteBranch(name);
    ctx.branchMap.delete(name);
    return { deleted: name };
  }
  if (args.action === "merge") {
    const name = args.name;
    if (name === undefined || !ctx.branchMap.has(name)) {
      throw unknownBranchError(name ?? "");
    }
    const targetName = args.target ?? "main";
    const target = ctx.requireBranch(targetName);
    if ((await ctx.distributedStore.getBranchHead(targetName)) === undefined) {
      await ctx.distributedStore.createBranch(
        targetName,
        target.headCommitId ?? undefined
      );
    }
    const mergeMetadata = resolveScopedMetadata(ctx.scopeDomain, undefined);
    await assertStoreRefScope(
      ctx.distributedStore,
      ctx.scopeDomain,
      targetName
    );
    await assertStoreRefScope(ctx.distributedStore, ctx.scopeDomain, name);
    let merged: Awaited<ReturnType<DistributedStore["merge"]>>;
    try {
      merged = await ctx.distributedStore.merge(targetName, name, {
        ...(args.conflictStrategy === undefined
          ? {}
          : { conflictStrategy: args.conflictStrategy }),
        ...(ctx.maxFacts === undefined ? {} : { maxFacts: ctx.maxFacts }),
        ...(mergeMetadata === undefined ? {} : { metadata: mergeMetadata }),
      });
    } catch (err) {
      throw mapFactBudgetError(err, ctx.maxFacts);
    }
    if (merged.status === "conflict") {
      throw new ConflictError(
        `Merge conflict merging "${name}" into "${targetName}".`,
        { actual: merged.conflicts.length, expected: 0 }
      );
    }
    const updatedRef = await ctx.distributedStore.getBranchHead(targetName);
    if (updatedRef?.headCommitId != null) {
      const nextDb = await ctx.distributedStore.loadSnapshot(
        updatedRef.headCommitId
      );
      assertWithinFactBudget(nextDb, ctx.maxFacts);
      nextDb.maxBaseFacts = ctx.maxFacts;
      target.db = nextDb;
      target.headCommitId = updatedRef.headCommitId;
      target.revision = updatedRef.epoch;
      ctx.notifyWatchers(target);
    }
    if (args.keepBranch !== true) {
      await assertStoreRefScope(ctx.distributedStore, ctx.scopeDomain, name);
      await ctx.distributedStore.deleteBranch(name);
      ctx.branchMap.delete(name);
    }
    return {
      changed: merged.status === "fast-forward" || merged.status === "merged",
      commitId: merged.commit?.commitId ?? target.headCommitId,
      merged: name,
      revision: target.revision,
      status: merged.status,
    };
  }
  throw new ApiError({
    code: "bad_request",
    message: `Unknown branch action "${String(args.action)}".`,
  });
};
